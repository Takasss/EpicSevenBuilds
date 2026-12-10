"""Conferência de PNG sem biblioteca de imagem.

Serve para os ícones de equipamento que chegam em data URL (builds do Samuh e
do Taka): confere assinatura, blocos, checksums e tamanho antes de gravar.
"""
import struct
import zlib

MAX_ICON_BYTES = 512 * 1024
MAX_TOTAL_BYTES = 16 * 1024 * 1024


def png_dimensions(data):
    """Validate bounds/chunks/checksums without an image-library dependency."""
    if len(data) > MAX_ICON_BYTES or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Ícone PNG inválido ou acima do limite.")
    pos, dimensions, has_data = 8, None, False
    while pos + 12 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, pos)
        end = pos + size + 12
        if end > len(data):
            break
        if zlib.crc32(data[pos + 4:end - 4]) & 0xFFFFFFFF != struct.unpack_from(">I", data, end - 4)[0]:
            raise ValueError("Checksum PNG inválido.")
        if dimensions is None:
            if kind != b"IHDR" or size != 13:
                raise ValueError("Cabeçalho PNG inválido.")
            dimensions = struct.unpack_from(">II", data, pos + 8)
            if not all(0 < n <= 2048 for n in dimensions):
                raise ValueError("Dimensões do ícone fora do limite.")
        elif kind == b"IHDR":
            raise ValueError("Cabeçalho PNG duplicado.")
        if kind == b"IDAT":
            has_data = True
        if kind == b"IEND":
            if size == 0 and end == len(data) and has_data:
                return dimensions
            break
        pos = end
    raise ValueError("Ícone PNG incompleto.")
