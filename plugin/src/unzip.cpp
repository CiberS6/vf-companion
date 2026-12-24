#include "unzip.h"

#include <algorithm>
#include <cstdint>

namespace unzip {
namespace {
constexpr size_t MAX_FILES = 500;

/** Lê bits do mais baixo para o mais alto. Depois do fim, `bad` fica ligado. */
struct Bits {
    const std::string& in;
    size_t at, end;
    uint32_t held = 0;
    int count = 0;
    bool bad = false;

    int take(int n) {
        while (count < n) {
            if (at >= end) { bad = true; return 0; }
            held |= static_cast<uint32_t>(static_cast<unsigned char>(in[at++])) << count;
            count += 8;
        }
        const int out = static_cast<int>(held & ((1u << n) - 1));
        held >>= n;
        count -= n;
        return out;
    }
};

/** Códigos de Huffman, só pelo comprimento de cada símbolo (RFC 1951). */
struct Codes {
    int count[16]{};
    std::vector<int> symbols;

    bool build(const int* lengths, int n) {
        std::fill(std::begin(count), std::end(count), 0);
        for (int i = 0; i < n; i++) count[lengths[i]]++;
        count[0] = 0;
        int left = 1;
        for (int i = 1; i < 16; i++) { left = left * 2 - count[i]; if (left < 0) return false; }
        int next[16]{};
        for (int i = 1; i < 15; i++) next[i + 1] = next[i] + count[i];
        symbols.assign(static_cast<size_t>(n), 0);
        for (int i = 0; i < n; i++) if (lengths[i]) symbols[static_cast<size_t>(next[lengths[i]]++)] = i;
        return true;
    }
    int read(Bits& bits) const {
        int code = 0, first = 0, index = 0;
        for (int length = 1; length < 16; length++) {
            code |= bits.take(1);
            if (bits.bad) return -1;
            if (code - count[length] < first) return symbols[static_cast<size_t>(index + code - first)];
            index += count[length];
            first = (first + count[length]) * 2;
            code *= 2;
        }
        return -1;
    }
};

bool tables(Bits& bits, Codes& letters, Codes& distances) {
    static constexpr int ORDER[19] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
    const int n = bits.take(5) + 257, m = bits.take(5) + 1, k = bits.take(4) + 4;
    if (bits.bad || n > 286 || m > 30) return false;
    int lengths[320]{};
    for (int i = 0; i < k; i++) lengths[ORDER[i]] = bits.take(3);
    Codes meta;
    if (bits.bad || !meta.build(lengths, 19)) return false;
    std::fill(std::begin(lengths), std::end(lengths), 0);
    for (int i = 0; i < n + m;) {
        const int symbol = meta.read(bits);
        if (symbol < 0) return false;
        if (symbol < 16) { lengths[i++] = symbol; continue; }
        if (symbol == 16 && i == 0) return false;
        const int value = symbol == 16 ? lengths[i - 1] : 0;
        int times = symbol == 16 ? 3 + bits.take(2) : symbol == 17 ? 3 + bits.take(3) : 11 + bits.take(7);
        if (bits.bad || i + times > n + m) return false;
        while (times--) lengths[i++] = value;
    }
    return lengths[256] && letters.build(lengths, n) && distances.build(lengths + n, m);
}

bool inflate(Bits bits, size_t size, std::string& out) {
    static constexpr int LENGTH[29] = {3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
    static constexpr int LENGTH_BITS[29] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
    static constexpr int BACK[30] = {1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
    static constexpr int BACK_BITS[30] = {0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
    out.reserve(size);
    for (bool last = false; !last;) {
        last = bits.take(1) != 0;
        const int type = bits.take(2);
        if (bits.bad || type == 3) return false;
        if (type == 0) {
            bits.held = 0;
            bits.count = 0;
            const int length = bits.take(16), check = bits.take(16);
            if (bits.bad || length != (check ^ 0xFFFF) || bits.end - bits.at < static_cast<size_t>(length) || out.size() + static_cast<size_t>(length) > size) return false;
            out.append(bits.in, bits.at, static_cast<size_t>(length));
            bits.at += static_cast<size_t>(length);
            continue;
        }
        Codes letters, distances;
        if (type == 1) {
            int lengths[288];
            for (int i = 0; i < 288; i++) lengths[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
            letters.build(lengths, 288);
            std::fill(lengths, lengths + 30, 5);
            distances.build(lengths, 30);
        } else if (!tables(bits, letters, distances)) return false;
        for (;;) {
            const int symbol = letters.read(bits);
            if (symbol < 0) return false;
            if (symbol == 256) break;
            if (symbol < 256) {
                if (out.size() >= size) return false;
                out += static_cast<char>(symbol);
                continue;
            }
            if (symbol > 285) return false;
            const int length = LENGTH[symbol - 257] + bits.take(LENGTH_BITS[symbol - 257]);
            const int far = distances.read(bits);
            if (far < 0 || far > 29) return false;
            const auto back = static_cast<size_t>(BACK[far] + bits.take(BACK_BITS[far]));
            if (bits.bad || back > out.size() || out.size() + static_cast<size_t>(length) > size) return false;
            // Letra a letra: a cópia pode apanhar o que ela própria escreveu.
            for (int i = 0; i < length; i++) out += out[out.size() - back];
        }
    }
    return out.size() == size;
}

uint32_t crc(const std::string& data) {
    uint32_t out = 0xFFFFFFFF;
    for (const char c : data) {
        out ^= static_cast<unsigned char>(c);
        for (int i = 0; i < 8; i++) out = out >> 1 ^ (0xEDB88320 & (0 - (out & 1)));
    }
    return ~out;
}

uint32_t number(const std::string& in, size_t at, int bytes) {
    uint32_t out = 0;
    for (int i = 0; i < bytes; i++) out |= static_cast<uint32_t>(static_cast<unsigned char>(in[at + static_cast<size_t>(i)])) << 8 * i;
    return out;
}
}

std::vector<File> read(const std::string& zip, size_t most) {
    constexpr size_t TAIL = 22, ENTRY = 46, LOCAL = 30;
    if (zip.size() < TAIL) return {};
    const auto tail = zip.rfind("PK\x05\x06", zip.size() - TAIL);
    if (tail == std::string::npos) return {};
    const size_t total = number(zip, tail + 10, 2);
    size_t at = number(zip, tail + 16, 4), sum = 0;
    if (total > MAX_FILES) return {};
    std::vector<File> out;
    for (size_t i = 0; i < total; i++) {
        if (at > tail || tail - at < ENTRY || number(zip, at, 4) != 0x02014B50) return {};
        const int method = static_cast<int>(number(zip, at + 10, 2));
        const size_t packed = number(zip, at + 20, 4), size = number(zip, at + 24, 4), name = number(zip, at + 28, 2), from = number(zip, at + 42, 4);
        const size_t next = at + ENTRY + name + number(zip, at + 30, 2) + number(zip, at + 32, 2);
        if (next > tail || from > tail || tail - from < LOCAL || number(zip, from, 4) != 0x04034B50) return {};
        File file{zip.substr(at + ENTRY, name), {}};
        // O PowerShell do Windows escreve os nomes com "\".
        std::replace(file.name.begin(), file.name.end(), '\\', '/');
        const size_t data = from + LOCAL + number(zip, from + 26, 2) + number(zip, from + 28, 2);
        sum += size;
        if (data > tail || tail - data < packed || sum > most) return {};
        if (method == 0 && packed == size) file.data = zip.substr(data, size);
        else if (method != 8 || !inflate(Bits{zip, data, data + packed}, size, file.data)) return {};
        if (crc(file.data) != number(zip, at + 16, 4)) return {};
        if (!file.name.ends_with('/')) out.push_back(std::move(file));
        at = next;
    }
    return out;
}
}
