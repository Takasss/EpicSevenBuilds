"""Local Npcap capture and bounded, directional TCP stream reassembly."""
from __future__ import annotations

import ctypes as c
import os
from pathlib import Path
import struct
import time

GAME_PORTS = {3333, 5222}
BPF_FILTER = b"tcp and (src port 3333 or src port 5222)"
MAX_CAPTURE_BYTES = 16 * 1024 * 1024
MAX_CAPTURE_PACKETS = 65536
MAX_CAPTURE_STREAMS = 4096
MAX_PACKET_BYTES = 262144


def tcp_segment(frame: bytes, linktype: int):
    """Return (ack, seq, payload) for game-port TCP, or None.

    Check Ethernet/VLAN and IP/TCP lengths, avoiding Ethernet padding and
    unsupported fragments. A zero IPv4 length occurs with Windows offload.
    """
    if linktype == 1:
        if len(frame) < 14:
            return None
        kind = int.from_bytes(frame[12:14], "big")
        offset = 14
        while kind in (0x8100, 0x88A8):
            if len(frame) < offset + 4:
                return None
            kind = int.from_bytes(frame[offset + 2:offset + 4], "big")
            offset += 4
        if kind not in (0x0800, 0x86DD):
            return None
        ip = frame[offset:]
    elif linktype in (0, 108):  # NULL / LOOP
        ip = frame[4:]
    elif linktype in (12, 101, 228, 229):  # raw IP
        ip = frame
    else:
        raise ValueError(f"Tipo de captura não suportado: {linktype}")
    if not ip:
        return None
    if ip[0] >> 4 == 4:
        if len(ip) < 20 or ip[9] != 6:
            return None
        ihl = (ip[0] & 15) * 4
        total = int.from_bytes(ip[2:4], "big") or len(ip)
        if ihl < 20 or total > len(ip) or total < ihl + 20:
            return None
        if int.from_bytes(ip[6:8], "big") & 0x3FFF:
            return None  # fragmented IP needs reassembly
        tcp = ip[ihl:total]
        addresses = (bytes(ip[12:16]), bytes(ip[16:20]))
    elif ip[0] >> 4 == 6:
        if len(ip) < 40:
            return None
        end = 40 + int.from_bytes(ip[4:6], "big")
        if end > len(ip):
            return None
        proto, offset = ip[6], 40
        while proto in (0, 43, 60):
            if offset + 2 > end:
                return None
            proto, size = ip[offset], (ip[offset + 1] + 1) * 8
            offset += size
        if proto != 6 or offset + 20 > end:
            return None
        tcp = ip[offset:end]
        addresses = (bytes(ip[8:24]), bytes(ip[24:40]))
    else:
        return None
    sport, dport, seq, ack = struct.unpack_from("!HHII", tcp)
    if not ({sport, dport} & GAME_PORTS):
        return None
    header = (tcp[12] >> 4) * 4
    if header < 20 or header > len(tcp):
        return None
    return (*addresses, sport, dport), ack, seq, bytes(tcp[header:]), tcp[13]


def tcp_payload(frame, linktype):
    segment = tcp_segment(frame, linktype)
    if segment and segment[3]:
        return segment[1:4]


class PacketBlocks:
    def __init__(self):
        self.groups = {}
        self.seen = set()
        self.packet_count = 0
        self.byte_count = 0
        self.duplicate_count = 0
        self.last_payload_at = None
        self.started_at = time.monotonic()
        self.truncated_count = 0
        self.dropped_count = 0
        self._cache = None
        self.generations = {}
        self.syns = {}

    def add(self, frame, linktype):
        parsed = tcp_segment(frame, linktype)
        if parsed is None:
            return
        flow, ack, seq, payload, flags = parsed
        # Requests and responses must never be concatenated. Only server data
        # contains the account snapshot needed by the decoder.
        if flow[2] not in GAME_PORTS:
            return
        if flags & 2:
            if flow not in self.syns and len(self.syns) >= MAX_CAPTURE_STREAMS:
                raise ValueError("Quantidade de conexões acima do limite. Inicie uma nova captura.")
            if flow in self.syns and self.syns[flow] != seq:
                self.generations[flow] = self.generations.get(flow, 0) + 1
            self.syns[flow] = seq
            seq = (seq + 1) & 0xFFFFFFFF
        if not payload:
            return
        stream = (flow, self.generations.get(flow, 0))
        identity = (stream, seq, payload)
        if identity in self.seen:
            self.duplicate_count += 1
            return
        if self.packet_count >= MAX_CAPTURE_PACKETS:
            raise ValueError("Quantidade de pacotes acima do limite. Inicie uma nova captura.")
        if stream not in self.groups and len(self.groups) >= MAX_CAPTURE_STREAMS:
            raise ValueError("Quantidade de fluxos acima do limite. Inicie uma nova captura.")
        if self.byte_count + len(payload) > MAX_CAPTURE_BYTES:
            raise ValueError("Captura excedeu 16 MB. Encerre e capture somente um login.")
        self.seen.add(identity)
        self.groups.setdefault(stream, []).append((seq, payload))
        self._cache = None
        self.packet_count += 1
        self.byte_count += len(payload)
        self.last_payload_at = time.monotonic()

    def blocks(self):
        if self._cache is not None:
            return list(self._cache)
        result = []
        for segments in self.groups.values():
            base = segments[0][0]
            ordered = sorted((((seq - base + 2**31) % 2**32 - 2**31, data)
                              for seq, data in segments), key=lambda item: item[0])
            start, data = ordered[0]
            chunk = bytearray(data)
            for position, data in ordered[1:]:
                end = start + len(chunk)
                if position > end:
                    # A gap is NOT a frame boundary: never invent missing bytes.
                    result.append(bytes(chunk).hex())
                    start, chunk = position, bytearray(data)
                    continue
                overlap = min(end - position, len(data))
                offset = position - start
                if chunk[offset:offset + overlap] != data[:overlap]:
                    raise ValueError("Segmentos TCP conflitantes. Inicie uma nova captura.")
                chunk.extend(data[overlap:])
            result.append(bytes(chunk).hex())
        self._cache = result
        return list(result)

    def stats(self):
        return {"packets": self.packet_count, "payloadBytes": self.byte_count,
                "duplicatesIgnored": self.duplicate_count, "streams": len(self.groups),
                "truncatedPackets": self.truncated_count, "droppedPackets": self.dropped_count,
                "elapsedSeconds": int(time.monotonic() - self.started_at)}


def read_pcap(path):
    """Offline classic pcap reader (not pcapng), without loading it all in RAM."""
    blocks = PacketBlocks()
    with Path(path).open("rb") as file:
        head = file.read(24)
        orders = {b"\xd4\xc3\xb2\xa1": "<", b"\xa1\xb2\xc3\xd4": ">",
                  b"\x4d\x3c\xb2\xa1": "<", b"\xa1\xb2\x3c\x4d": ">"}
        if len(head) != 24 or head[:4] not in orders:
            raise ValueError("Arquivo inválido: use pcap clássico, não pcapng.")
        order = orders[head[:4]]
        linktype = struct.unpack_from(order + "I", head, 20)[0] & 0xFFFF
        while record := file.read(16):
            if len(record) != 16:
                raise ValueError("Cabeçalho pcap incompleto.")
            size = struct.unpack_from(order + "I", record, 8)[0]
            if size > 1024 * 1024:
                raise ValueError("Pacote pcap excede o limite de tamanho.")
            frame = file.read(size)
            if len(frame) != size:
                raise ValueError("Pacote pcap truncado.")
            blocks.add(frame, linktype)
    return blocks


class _Device(c.Structure):
    pass


_Device._fields_ = [("next", c.POINTER(_Device)), ("name", c.c_char_p),
                    ("description", c.c_char_p), ("addresses", c.c_void_p),
                    ("flags", c.c_uint)]


class _Header(c.Structure):
    # Windows timeval uses 32-bit longs even in 64-bit builds.
    _fields_ = [("seconds", c.c_int32), ("micros", c.c_int32),
                ("caplen", c.c_uint32), ("length", c.c_uint32)]


class _Program(c.Structure):
    _fields_ = [("length", c.c_uint), ("instructions", c.c_void_p)]


class _Stats(c.Structure):
    _fields_ = [("received", c.c_uint), ("dropped", c.c_uint),
                ("interface_dropped", c.c_uint), ("captured", c.c_uint)]


class Npcap:
    def __init__(self):
        if os.name != "nt":
            raise RuntimeError("A captura ao vivo usa Npcap no Windows.")
        if c.sizeof(c.c_void_p) != 8:
            raise RuntimeError("A captura exige Python de 64 bits para carregar o Npcap instalado.")
        # Resolve the real Windows system directory, not a configurable DLL path.
        kernel = c.WinDLL("kernel32", use_last_error=True)
        kernel.GetSystemDirectoryW.argtypes = [c.c_wchar_p, c.c_uint]
        kernel.GetSystemDirectoryW.restype = c.c_uint
        system = c.create_unicode_buffer(32768)
        size = kernel.GetSystemDirectoryW(system, len(system))
        if not 0 < size < len(system):
            raise RuntimeError("Não foi possível localizar a pasta de sistema do Windows.")
        dll_dir = Path(system.value) / "Npcap"
        if not (dll_dir / "wpcap.dll").is_file():
            raise RuntimeError("Npcap não encontrado. Instale Npcap de 64 bits.")
        self.dll_directory = os.add_dll_directory(str(dll_dir))
        # Dependencies may come only from the Npcap directory or System32.
        self.lib = c.CDLL(str(dll_dir / "wpcap.dll"), winmode=0x00000100 | 0x00000800)
        definitions = {
            "pcap_findalldevs": ([c.POINTER(c.POINTER(_Device)), c.c_char_p], c.c_int),
            "pcap_freealldevs": ([c.POINTER(_Device)], None),
            "pcap_create": ([c.c_char_p, c.c_char_p], c.c_void_p),
            "pcap_set_snaplen": ([c.c_void_p, c.c_int], c.c_int),
            "pcap_set_promisc": ([c.c_void_p, c.c_int], c.c_int),
            "pcap_set_timeout": ([c.c_void_p, c.c_int], c.c_int),
            "pcap_set_buffer_size": ([c.c_void_p, c.c_int], c.c_int),
            "pcap_activate": ([c.c_void_p], c.c_int),
            "pcap_stats": ([c.c_void_p, c.POINTER(_Stats)], c.c_int),
            "pcap_close": ([c.c_void_p], None),
            "pcap_datalink": ([c.c_void_p], c.c_int),
            "pcap_geterr": ([c.c_void_p], c.c_char_p),
            "pcap_compile": ([c.c_void_p, c.POINTER(_Program), c.c_char_p, c.c_int, c.c_uint32], c.c_int),
            "pcap_setfilter": ([c.c_void_p, c.POINTER(_Program)], c.c_int),
            "pcap_freecode": ([c.POINTER(_Program)], None),
            "pcap_setnonblock": ([c.c_void_p, c.c_int, c.c_char_p], c.c_int),
            "pcap_next_ex": ([c.c_void_p, c.POINTER(c.POINTER(_Header)), c.POINTER(c.c_void_p)], c.c_int),
        }
        for name, (args, result) in definitions.items():
            fn = getattr(self.lib, name)
            fn.argtypes, fn.restype = args, result

    def devices(self):
        devices, error = c.POINTER(_Device)(), c.create_string_buffer(256)
        if self.lib.pcap_findalldevs(c.byref(devices), error) != 0:
            raise RuntimeError(error.value.decode(errors="replace"))
        found = []
        try:
            current = devices
            while current:
                value = current.contents
                found.append({"name": value.name.decode(),
                              "description": (value.description or value.name).decode(errors="replace"),
                              "flags": value.flags})
                current = value.next
        finally:
            self.lib.pcap_freealldevs(devices)
        return found

    def _open(self, name):
        error = c.create_string_buffer(256)
        handle = self.lib.pcap_create(name.encode(), error)
        if not handle:
            raise RuntimeError(error.value.decode(errors="replace"))
        try:
            for name, value in (("pcap_set_snaplen", MAX_PACKET_BYTES), ("pcap_set_promisc", 0),
                                ("pcap_set_timeout", 100), ("pcap_set_buffer_size", 4 * 1024 * 1024)):
                if getattr(self.lib, name)(handle, value) != 0:
                    raise RuntimeError(self.lib.pcap_geterr(handle).decode(errors="replace"))
            if self.lib.pcap_activate(handle) < 0:
                raise RuntimeError(self.lib.pcap_geterr(handle).decode(errors="replace"))
            program = _Program()
            if self.lib.pcap_compile(handle, c.byref(program), BPF_FILTER, 1, 0xFFFFFFFF) != 0:
                raise RuntimeError(self.lib.pcap_geterr(handle).decode(errors="replace"))
            try:
                if self.lib.pcap_setfilter(handle, c.byref(program)) != 0:
                    raise RuntimeError(self.lib.pcap_geterr(handle).decode(errors="replace"))
            finally:
                self.lib.pcap_freecode(c.byref(program))
            if self.lib.pcap_setnonblock(handle, 1, error) != 0:
                raise RuntimeError(error.value.decode(errors="replace"))
            linktype = self.lib.pcap_datalink(handle)
            if linktype not in (0, 1, 12, 101, 108, 228, 229):
                raise RuntimeError(f"Tipo de captura não suportado: {linktype}")
            return handle, linktype
        except Exception:
            self.lib.pcap_close(handle)
            raise

    def capture(self, stop, seconds=600, interfaces=None, on_progress=None, on_ready=None, on_tick=None):
        handles, warnings, blocks = [], [], PacketBlocks()
        names = interfaces or [d["name"] for d in self.devices() if d["flags"] & 2]
        try:
            for name in names:
                try:
                    handles.append(self._open(name))
                except (OSError, RuntimeError) as exc:
                    warnings.append(f"{name}: {exc}")
            if not handles:
                raise RuntimeError("Não foi possível abrir uma interface Npcap. " + " | ".join(warnings))
            if on_ready:
                on_ready(len(handles), warnings)
            deadline, last_update = time.monotonic() + seconds, 0
            header, data = c.POINTER(_Header)(), c.c_void_p()
            while not stop.is_set() and time.monotonic() < deadline:
                for handle, linktype in list(handles):
                    for _ in range(256):  # bounded batch keeps Stop responsive
                        if stop.is_set():
                            break
                        code = self.lib.pcap_next_ex(handle, c.byref(header), c.byref(data))
                        if code == 0:
                            break
                        if code < 0:
                            warnings.append(self.lib.pcap_geterr(handle).decode(errors="replace"))
                            handles.remove((handle, linktype))
                            self.lib.pcap_close(handle)
                            if not handles:
                                raise RuntimeError("Todas as interfaces de captura foram desconectadas. " + warnings[-1])
                            break
                        if header.contents.caplen > MAX_PACKET_BYTES:
                            raise RuntimeError("Npcap retornou um pacote acima do limite de leitura.")
                        if header.contents.caplen < header.contents.length:
                            blocks.truncated_count += 1
                        blocks.add(c.string_at(data, header.contents.caplen), linktype)
                now = time.monotonic()
                if now - last_update >= 0.5:
                    dropped = 0
                    for handle, _ in handles:
                        stats = _Stats()
                        if self.lib.pcap_stats(handle, c.byref(stats)) == 0:
                            dropped += stats.dropped + stats.interface_dropped
                    blocks.dropped_count = dropped
                    if on_progress:
                        on_progress(blocks.stats())
                    # This callback only schedules/polls a separate decoder.
                    # It must never run binary analysis on the receiving thread.
                    if on_tick:
                        on_tick(blocks)
                    last_update = now
                stop.wait(0.02)
            return blocks, warnings
        finally:
            for handle, _ in handles:
                self.lib.pcap_close(handle)
