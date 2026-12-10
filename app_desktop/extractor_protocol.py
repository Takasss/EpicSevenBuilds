"""Bounded transport of reassembled server payloads, without game decoding."""
import struct

CONTENT_TYPE = "application/vnd.epicseven.capture"
MAX_BODY_BYTES = 16 * 1024 * 1024
MAX_BLOCKS = 4096
MAGIC = b"E7C1"


def encode_capture(hex_blocks):
    if not isinstance(hex_blocks, list) or not 1 <= len(hex_blocks) <= MAX_BLOCKS:
        raise ValueError("Quantidade de fluxos da captura inválida.")
    body = bytearray(MAGIC + struct.pack("!I", len(hex_blocks)))
    for block in hex_blocks:
        if not isinstance(block, str) or not block or len(block) % 2:
            raise ValueError("Fluxo da captura inválido.")
        if len(body) + 4 + len(block) // 2 > MAX_BODY_BYTES:
            raise ValueError("Captura excedeu o limite de envio de 16 MB.")
        data = bytes.fromhex(block)
        if len(data) * 2 != len(block):
            raise ValueError("Fluxo da captura inválido.")
        body.extend(struct.pack("!I", len(data)))
        body.extend(data)
    return bytes(body)


def decode_capture(body):
    if not isinstance(body, bytes) or not 8 <= len(body) <= MAX_BODY_BYTES or body[:4] != MAGIC:
        raise ValueError("Formato de captura inválido.")
    count = struct.unpack_from("!I", body, 4)[0]
    if not 1 <= count <= MAX_BLOCKS:
        raise ValueError("Quantidade de fluxos inválida.")
    blocks, offset = [], 8
    for _ in range(count):
        if offset + 4 > len(body):
            raise ValueError("Captura truncada.")
        size = struct.unpack_from("!I", body, offset)[0]
        offset += 4
        if not size or offset + size > len(body):
            raise ValueError("Captura truncada.")
        blocks.append(body[offset:offset + size].hex())
        offset += size
    if offset != len(body):
        raise ValueError("Dados excedentes na captura.")
    return blocks
