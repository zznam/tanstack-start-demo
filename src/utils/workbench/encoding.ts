import type { Experiment } from './types.ts'
import { control, trace } from './model.ts'

function binary(value: number, width: number) {
  return width ? value.toString(2).padStart(width, '0') : ''
}

function hex(bytes: number[]) {
  return bytes.map(byte => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ')
}

const huffman: Experiment = {
  id: 'canonical-huffman-codes', title: 'Canonical Huffman codes',
  question: 'How does changing symbol frequency affect an optimal prefix code and the payload needed to transmit the same alphabet?',
  controls: [control('a', 'Extra A symbols', 0, 8, 4), control('d', 'Extra D symbols', 0, 8, 0)],
  run({ a, d }) {
    const log = trace()
    const text = 'ABACABAD' + 'A'.repeat(a) + 'D'.repeat(d)
    const lengths = new Map<string, number>()
    const nodes = [...new Set(text)].map(symbol => {
      lengths.set(symbol, 0)
      return { symbols: symbol, count: [...text].filter(c => c === symbol).length }
    })
    while (nodes.length > 1) {
      nodes.sort((x, y) => x.count - y.count || x.symbols.localeCompare(y.symbols, 'en'))
      const [left, right] = nodes.splice(0, 2)
      const symbols = [...left.symbols + right.symbols].sort().join('')
      for (const c of symbols) lengths.set(c, lengths.get(c)! + 1)
      nodes.push({ symbols, count: left.count + right.count })
      log.record('Merge lowest weights', left.symbols + ' (' + left.count + ') and ' + right.symbols + ' (' + right.count + ') each gain one level.')
    }
    const ordered = [...lengths].sort(([x, lx], [y, ly]) => lx - ly || x.localeCompare(y, 'en'))
    const codes = new Map<string, string>()
    let next = 0
    let previousWidth = 0
    for (const [symbol, width] of ordered) {
      next *= 2 ** (width - previousWidth)
      codes.set(symbol, binary(next, width))
      log.record('Assign canonical code', symbol + ' receives ' + codes.get(symbol) + ' (' + width + ' bits).')
      next++
      previousWidth = width
    }
    const payload = [...text].map(c => codes.get(c)).join('')
    const symbols = new Map([...codes].map(([c, bits]) => [bits, c]))
    let prefix = ''
    let decoded = ''
    for (const bit of payload) {
      prefix += bit
      if (symbols.has(prefix)) {
        decoded += symbols.get(prefix)
        prefix = ''
      }
    }
    return log.finish({ Codebook: [...codes].map(([c, bits]) => c + '=' + bits).join(', '), 'Payload bits': payload.length, Payload: payload, Decoded: decoded },
      'The tree supplies code lengths. Sorting by length and then by symbol assigns reproducible canonical codes. The payload length excludes the codebook.')
  },
}

const lz77: Experiment = {
  id: 'lz77-sliding-matches', title: 'LZ77 sliding-window matches',
  question: 'Which repeated substrings can a decoder reconstruct by copying earlier output, including overlapping matches?',
  controls: [control('window', 'History window (characters)', 1, 8, 6), control('minimum', 'Minimum match length', 2, 4, 3)],
  run({ window, minimum }) {
    const log = trace()
    const text = 'ABCABCABCABXABX'
    const tokens: ({ literal: string } | { distance: number; length: number })[] = []
    for (let i = 0; i < text.length;) {
      let distance = 0
      let length = 0
      for (let offset = 1; offset <= Math.min(window, i); offset++) {
        let run = 0
        while (i + run < text.length && text[i + run] === text[i + run - offset]) run++
        if (run > length) { length = run; distance = offset }
      }
      if (length >= minimum) {
        tokens.push({ distance, length })
        log.record('Emit backreference', 'At position ' + i + ', copy ' + length + ' characters from distance ' + distance + '.')
        i += length
      } else {
        tokens.push({ literal: text[i] })
        log.record('Emit literal', 'Position ' + i + ' contributes ' + text[i] + '.')
        i++
      }
    }
    let decoded = ''
    for (const token of tokens) {
      if ('literal' in token) decoded += token.literal
      else for (let i = 0; i < token.length; i++) decoded += decoded[decoded.length - token.distance]
    }
    return log.finish({ Tokens: tokens.length, Backreferences: tokens.filter(t => 'distance' in t).length, Decoded: decoded },
      'Greedy parsing takes the longest match and breaks ties in favor of the nearest source. Each copied character immediately becomes available to an overlapping backreference. Token counts exclude wire-format framing.')
  },
}

const lzw: Experiment = {
  id: 'lzw-dictionary-growth', title: 'LZW dictionary growth',
  question: 'How does a phrase dictionary grow in sync on both sides when the decoder encounters the next code before its entry exists?',
  controls: [control('symbols', 'Source prefix length', 4, 16, 12), control('capacity', 'Dictionary slots including A and B', 3, 12, 8)],
  run({ symbols, capacity }) {
    const log = trace()
    const source = 'ABABABAABABABBBA'.slice(0, symbols)
    const index = new Map([['A', 0], ['B', 1]])
    const codes: number[] = []
    let phrase = source[0]
    for (const char of source.slice(1)) {
      if (index.has(phrase + char)) {
        phrase += char
      } else {
        codes.push(index.get(phrase)!)
        log.record('Emit phrase ' + phrase, 'Output code ' + index.get(phrase) + '. ' +
          (index.size < capacity ? 'Install ' + (phrase + char) + ' at code ' + index.size + '.' : 'The dictionary is full.'))
        if (index.size < capacity) index.set(phrase + char, index.size)
        phrase = char
      }
    }
    codes.push(index.get(phrase)!)
    log.record('Flush final phrase', 'Output ' + phrase + ' with code ' + codes.at(-1) + '.')
    const dictionary = ['A', 'B']
    let previous = dictionary[codes[0]]
    let decoded = previous
    let inferred = 0
    for (const code of codes.slice(1)) {
      let word = dictionary[code]
      if (word === undefined) {
        // The encoder can be exactly one entry ahead when a phrase overlaps itself.
        if (code !== dictionary.length) throw new Error('Invalid LZW stream')
        word = previous + previous[0]
        inferred++
        log.record('Resolve next dictionary code', 'Code ' + code + ' expands to the prior phrase plus its first character: ' + word + '.')
      }
      decoded += word
      if (dictionary.length < capacity) dictionary.push(previous + word[0])
      previous = word
    }
    return log.finish({ Codes: codes.join(', '), 'Codes emitted': codes.length, 'Final dictionary size': dictionary.length, 'Inferred phrases': inferred, Decoded: decoded },
      'The alphabet starts with codes 0 and 1. Both ends stop adding entries at the same capacity. This experiment counts phrase codes before any bit-width or framing policy.')
  },
}

const transform: Experiment = {
  id: 'burrows-wheeler-block', title: 'Burrows–Wheeler block transform',
  question: 'What happens to repeated symbols when a block is sorted by cyclic context, and how can the original block be recovered?',
  controls: [control('word', 'Word (1 BANANA, 2 PANAMA, 3 MISSISSIPPI)', 1, 3, 1), control('copies', 'Word repetitions in block', 1, 2, 1)],
  run({ word, copies }) {
    const log = trace()
    const source = ['BANANA', 'PANAMA', 'MISSISSIPPI'][word - 1].repeat(copies) + '$'
    const rotations = Array.from({ length: source.length }, (_, i) => source.slice(i) + source.slice(0, i)).sort()
    const column = rotations.map(row => row.at(-1)).join('')
    const index = rotations.indexOf(source)
    rotations.forEach((row, i) => log.record('Sorted rotation ' + i, row + ' contributes final symbol ' + row.at(-1) + '.'))
    let rows = Array<string>(column.length).fill('')
    for (let i = 0; i < column.length; i++) rows = rows.map((row, j) => column[j] + row).sort()
    const decoded = rows[index].slice(0, -1)
    log.record('Rebuild sorted rotations', 'Prepend the last column and sort ' + column.length + ' times. Original row ' + index + ' gives ' + rows[index] + '.')
    return log.finish({ 'Last column': column, 'Original row': index, 'Adjacent runs': [...column].filter((c, i) => i === 0 || c !== column[i - 1]).length, Decoded: decoded },
      'The unique $ sentinel sorts before letters. This reversible permutation preserves the number of symbols and can cluster repeated bytes for a subsequent coder.')
  },
}

const mtf: Experiment = {
  id: 'move-to-front-ranks', title: 'Move-to-front rank coding',
  question: 'How do different source orders change the ranks sent by an adaptive symbol list?',
  controls: [control('group', 'Order (0 interleaved, 1 grouped)', 0, 1, 0), control('reverse', 'Reverse starting alphabet (0 no, 1 yes)', 0, 1, 0)],
  run({ group, reverse }) {
    const log = trace()
    const source = group ? [...'ABRACADABRA'].sort().join('') : 'ABRACADABRA'
    const initial = [...'ABCDR']
    if (reverse) initial.reverse()
    const alphabet = [...initial]
    const ranks = [...source].map(c => {
      const rank = alphabet.indexOf(c)
      alphabet.unshift(...alphabet.splice(rank, 1))
      log.record('Transmit rank ' + rank, c + ' moves to the front. New list: ' + alphabet.join('') + '.')
      return rank
    })
    const decoder = [...initial]
    let decoded = ''
    for (const rank of ranks) {
      const [c] = decoder.splice(rank, 1)
      decoded += c
      decoder.unshift(c)
    }
    return log.finish({ Ranks: ranks.join(', '), 'Zero ranks': ranks.filter(rank => rank === 0).length, 'Rank sum': ranks.reduce((a, b) => a + b, 0), Decoded: decoded },
      'Both ends use the same initial list. An immediate repeat always emits zero. An entropy coder can then exploit a skew toward small ranks.')
  },
}

const rice: Experiment = {
  id: 'rice-quotient-remainder', title: 'Rice quotient and remainder coding',
  question: 'How does changing the power-of-two divisor trade unary quotient length against fixed remainder width?',
  controls: [control('k', 'Remainder width k (bits)', 0, 4, 2), control('tail', 'Last unsigned sample', 0, 24, 14)],
  run({ k, tail }) {
    const log = trace()
    const divisor = 2 ** k
    const values = [0, 1, 2, 3, tail]
    const words = values.map(value => {
      const quotient = Math.floor(value / divisor)
      const remainder = value % divisor
      const bits = '1'.repeat(quotient) + '0' + binary(remainder, k)
      log.record('Encode ' + value, 'Quotient ' + quotient + ', remainder ' + remainder + '. Emit ' + bits + '.')
      return bits
    })
    const bits = words.join('')
    const decoded: number[] = []
    let i = 0
    while (i < bits.length) {
      let quotient = 0
      while (bits[i++] === '1') quotient++
      const remainder = k ? parseInt(bits.slice(i, i + k), 2) : 0
      i += k
      decoded.push(quotient * divisor + remainder)
    }
    return log.finish({ Codewords: words.join(' · '), 'Payload bits': bits.length, Decoded: decoded.join(', ') },
      'Each unsigned integer emits one unary quotient followed by exactly k remainder bits. With k equal to zero, only the unary code remains.')
  },
}

const varint: Experiment = {
  id: 'zigzag-varint-bytes', title: 'ZigZag signed varints',
  question: 'Which signed values fit in one byte after ZigZag maps them to unsigned LEB128 payloads?',
  controls: [control('coefficient', 'Signed coefficient', -96, 96, -64), control('shift', 'Left shift (groups of four bits)', 0, 3, 0)],
  run({ coefficient, shift }) {
    const log = trace()
    const original = coefficient * 2 ** (4 * shift)
    const zigzag = original < 0 ? -2 * original - 1 : 2 * original
    log.record('Map signed value', original + ' maps to unsigned integer ' + zigzag + '.')
    let remaining = zigzag
    const bytes: number[] = []
    do {
      const payload = remaining % 128
      remaining = Math.floor(remaining / 128)
      bytes.push(payload + (remaining ? 128 : 0))
      log.record('Emit byte ' + hex([bytes.at(-1)!]), 'Low seven bits carry ' + payload + '. ' + (remaining ? 'Continue with ' + remaining + '.' : 'The continuation flag is clear.'))
    } while (remaining)
    const unsigned = bytes.reduce((sum, byte, i) => sum + (byte & 127) * 128 ** i, 0)
    const decoded = unsigned % 2 ? -(unsigned + 1) / 2 : unsigned / 2
    return log.finish({ 'ZigZag integer': zigzag, 'Encoded bytes': hex(bytes), 'Byte count': bytes.length, Decoded: decoded },
      'ZigZag interleaves positive and negative magnitudes. Unsigned LEB128 writes the least-significant group first, setting the top bit on every nonfinal byte.')
  },
}

const arithmetic: Experiment = {
  id: 'arithmetic-interval-tag', title: 'Arithmetic interval coding',
  question: 'How does the assumed probability of A change the interval and shortest terminating binary tag for a complete message?',
  controls: [control('weight', 'A frequency out of four', 1, 3, 3), control('pattern', 'Message (1 AAAAA, 2 ABABA, 3 BBBBA)', 1, 3, 2)],
  run({ weight, pattern }) {
    const log = trace()
    const source = ['AAAAA', 'ABABA', 'BBBBA'][pattern - 1]
    const scale = 4 ** source.length
    let low = 0
    let high = scale
    for (const c of source) {
      const split = low + (high - low) * weight / 4
      if (c === 'A') high = split
      else low = split
      log.record('Narrow to ' + c, 'Integer interval [' + low + ', ' + high + ') on a scale of ' + scale + '.')
    }
    // All endpoints have denominator 4^length. A finite binary tag always exists on this grid.
    let width = 1
    let numerator = Math.ceil(low * 2 ** width / scale)
    while (numerator * scale >= high * 2 ** width) {
      width++
      numerator = Math.ceil(low * 2 ** width / scale)
    }
    const tag = binary(numerator, width)
    log.record('Choose a binary point', '0.' + tag + ' falls inside the final half-open interval.')
    let decoded = ''
    low = 0
    high = scale
    for (let i = 0; i < source.length; i++) {
      const split = low + (high - low) * weight / 4
      if (numerator * scale < split * 2 ** width) { decoded += 'A'; high = split }
      else { decoded += 'B'; low = split }
    }
    return log.finish({ 'Final interval': '[' + low + ', ' + high + ') / ' + scale, 'Binary tag': tag, 'Tag bits': width, Decoded: decoded },
      'The decoder knows the frequency model, symbol count and tag length. The tag names an exact binary point in the interval. This small block model uses integer arithmetic and at least one tag bit.')
  },
}

const timestamps: Experiment = {
  id: 'timestamp-delta-of-delta', title: 'Delta-of-delta timestamps',
  question: 'How many payload bits represent a timestamp series when steady intervals get a one-bit code and changed intervals get an explicit adjustment?',
  controls: [control('period', 'Base sample period (ms)', 5, 12, 8), control('jitter', 'Occasional extra delay (ms)', 0, 4, 2)],
  run({ period, jitter }) {
    const log = trace()
    const intervals = [period, period, period + jitter, period, period, period + jitter, period + jitter]
    const times = [1000]
    for (const delta of intervals) times.push(times.at(-1)! + delta)
    const firstDelta = times[1] - times[0]
    const words: string[] = []
    log.record('Store anchors', 'First timestamp is ' + times[0] + ' ms. First interval is ' + firstDelta + ' ms.')
    let previous = firstDelta
    for (let i = 2; i < times.length; i++) {
      const current = times[i] - times[i - 1]
      const change = current - previous
      const bits = change ? '1' + binary(change + 4, 4) : '0'
      words.push(bits)
      log.record('Encode interval change', 'At ' + times[i] + ' ms the interval is ' + current + ' ms. Change ' + change + ' maps to ' + bits + '.')
      previous = current
    }
    const bits = words.join('')
    const restored = [times[0], times[0] + firstDelta]
    let delta = firstDelta
    for (let i = 0; i < bits.length;) {
      if (bits[i++] === '1') {
        delta += parseInt(bits.slice(i, i + 4), 2) - 4
        i += 4
      }
      restored.push(restored.at(-1)! + delta)
    }
    return log.finish({ 'Unchanged intervals encoded': words.filter(w => w === '0').length, 'Payload bits': bits.length, Payload: bits, 'Restored times (ms)': restored.join(', ') },
      'This demonstration format writes zero for an unchanged interval. A one introduces a four-bit adjustment biased by four. Payload size excludes the base timestamp and first interval.')
  },
}

const packing: Experiment = {
  id: 'frame-of-reference-packing', title: 'Frame-of-reference bit packing',
  question: 'How many bits per integer are needed when a block stores its minimum value once and packs offsets from that base?',
  controls: [control('base', 'Smallest measurement', 0, 31, 12), control('spread', 'Offset scale', 0, 8, 3)],
  run({ base, spread }) {
    const log = trace()
    const values = [0, 1, 2, 1, 0, 2].map(offset => base + offset * spread)
    const minimum = Math.min(...values)
    const range = Math.max(...values) - minimum
    const width = Math.ceil(Math.log2(range + 1))
    log.record('Write block metadata', 'Base ' + minimum + ', item count ' + values.length + ', width ' + width + ' bits.')
    const bits = values.map(value => {
      const encoded = binary(value - minimum, width)
      log.record('Pack ' + value, 'Offset ' + (value - minimum) + ' uses ' + (encoded || 'zero payload bits') + '.')
      return encoded
    }).join('')
    const byteCount = Math.ceil(bits.length / 8)
    const padded = bits.padEnd(8 * byteCount, '0')
    const bytes = Array.from({ length: byteCount }, (_, i) => parseInt(padded.slice(8 * i, 8 * i + 8), 2))
    const wire = bytes.map(byte => binary(byte, 8)).join('')
    const decoded = Array.from({ length: values.length }, (_, i) => minimum + (width ? parseInt(wire.slice(i * width, (i + 1) * width), 2) : 0))
    return log.finish({ 'Bits per value': width, 'Payload bytes': byteCount, 'Wire payload': bytes.length ? hex(bytes) : 'Empty', 'Trailing pad bits': byteCount * 8 - bits.length, Decoded: decoded.join(', ') },
      'Offsets are packed most-significant bit first and padded once at the end. A constant block needs only its metadata. Payload byte counts exclude the base, width and item count.')
  },
}

const unicode: Experiment = {
  id: 'utf8-scalar-encoding', title: 'UTF-8 scalar encoding',
  question: 'What happens to byte length and validity when a code point crosses a UTF-8 width boundary or the surrogate range?',
  controls: [control('band', 'Base (1 U+007C, 2 U+07FC, 3 U+D7FC, 4 U+FFFC, 5 U+10FFFC)', 1, 5, 2), control('offset', 'Code-point offset', 0, 8, 4)],
  run({ band, offset }) {
    const log = trace()
    const point = [0x7c, 0x7fc, 0xd7fc, 0xfffc, 0x10fffc][band - 1] + offset
    const notation = (value: number) => 'U+' + value.toString(16).toUpperCase().padStart(4, '0')
    const invalid = point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)
    if (invalid) {
      log.record('Reject code point ' + notation(point), point > 0x10ffff ? 'The value exceeds the maximum Unicode scalar.' : 'Surrogate code points are reserved for UTF-16 pairs.')
      return log.finish({ Bytes: 'None', 'Byte length': 0, Decoded: 'Invalid scalar' }, 'UTF-8 encodes only Unicode scalar values. This encoder reports an error for invalid input.')
    }
    const length = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
    const prefixes = [0, 0, 0xc0, 0xe0, 0xf0]
    let remaining = point
    const bytes = new Array<number>(length)
    for (let i = length - 1; i >= 1; i--) {
      bytes[i] = 0x80 | (remaining & 0x3f)
      remaining >>>= 6
      log.record('Fill continuation byte ' + i, 'Carry six low payload bits with the 10 prefix: ' + binary(bytes[i], 8) + '.')
    }
    bytes[0] = prefixes[length] | remaining
    log.record('Write leading byte', notation(point) + ' needs ' + length + ' bytes. The first byte is ' + binary(bytes[0], 8) + '.')
    const masks = [0, 127, 31, 15, 7]
    const decoded = bytes.slice(1).reduce((value, byte) => value * 64 + (byte & 0x3f), bytes[0] & masks[length])
    return log.finish({ Bytes: hex(bytes), 'Byte length': length, Decoded: notation(decoded) }, 'Continuation bytes carry six bits each. The encoder chooses the shortest valid UTF-8 form for the scalar value, including valid noncharacters.')
  },
}

const hamming: Experiment = {
  id: 'hamming-secded-word', title: 'Hamming single-error correction and double-error detection',
  question: 'Which received eight-bit words can an extended Hamming decoder correct after up to two bit flips?',
  controls: [control('data', 'Four-bit data value', 0, 15, 10), control('flip1', 'First flip position (0 none)', 0, 8, 3), control('flip2', 'Second flip position (0 none)', 0, 8, 0)],
  run({ data, flip1, flip2 }) {
    const log = trace()
    const dataPositions = [3, 5, 6, 7]
    const word = Array<number>(9).fill(0)
    dataPositions.forEach((position, i) => { word[position] = (data >>> i) & 1 })
    function parityCheck(bits: number[], mask: number) {
      let parity = 0
      for (let i = 1; i <= 7; i++) if (i & mask) parity ^= bits[i]
      return parity
    }
    for (const p of [1, 2, 4]) word[p] = parityCheck(word, p)
    word[8] = word.reduce((a, b) => a ^ b, 0)
    log.record('Set even parity', 'Data bits, least significant first, occupy positions 3, 5, 6 and 7. Position 8 supplies overall parity.')
    const received = [...word]
    for (const p of [flip1, flip2]) if (p) { received[p] ^= 1; log.record('Flip position ' + p, 'Received bits in position order: ' + received.slice(1).join('') + '.') }
    const receivedText = received.slice(1).join('')
    const syndrome = [1, 2, 4].reduce((sum, p) => sum + p * parityCheck(received, p), 0)
    const odd = received.reduce((a, b) => a ^ b, 0)
    const correction = odd ? syndrome || 8 : 0
    const double = !odd && syndrome !== 0
    const outcome = double ? 'Double error detected' : correction ? 'Single error corrected' : 'Clean'
    if (correction) received[correction] ^= 1
    log.record(outcome, 'Hamming syndrome ' + syndrome + ', overall parity ' + (odd ? 'odd' : 'even') + '.' + (correction ? ' Correct position ' + correction + '.' : ''))
    const decoded = dataPositions.reduce((v, position, i) => v + received[position] * 2 ** i, 0)
    return log.finish({ Sent: word.slice(1).join(''), Received: receivedText, Outcome: outcome, 'Corrected position': correction, Decoded: double ? 'Unavailable' : decoded },
      'The guarantee assumes at most two flipped positions. A repeated flip of the same position cancels. Double errors are reported without decoding the data.')
  },
}

const erasure: Experiment = {
  id: 'xor-erasure-parity', title: 'XOR shard erasure recovery',
  question: 'Which missing shards can be rebuilt from three data shards and one byte-wise XOR parity shard?',
  controls: [control('mask', 'Erasure mask (data A=1, B=2, C=4, parity=8)', 0, 15, 2), control('seed', 'Sample pattern seed', 0, 7, 3)],
  run({ mask, seed }) {
    const log = trace()
    const names = ['A', 'B', 'C', 'P']
    const data = Array.from({ length: 3 }, (_, row) => Array.from({ length: 4 }, (_, col) => (29 * (row + 1) + 41 * col + 13 * seed) % 256))
    const parity = data[0].map((_, col) => data.reduce((v, row) => v ^ row[col], 0))
    const shards: (number[] | null)[] = [...data, parity].map((shard, i) => (mask & (1 << i)) ? null : shard)
    log.record('Build parity shard', 'A XOR B XOR C, byte by byte, produces P = ' + hex(parity) + '.')
    const lost = names.filter((_, i) => shards[i] === null)
    log.record('Read surviving shards', 'Missing positions: ' + (lost.join(', ') || 'none') + '.')
    if (lost.length === 1) {
      const missing = shards.indexOf(null)
      const survivors = shards.filter((shard): shard is number[] => shard !== null)
      const rebuilt = survivors[0].map((_, col) => survivors.reduce((v, shard) => v ^ shard[col], 0))
      shards[missing] = rebuilt
      log.record('Rebuild ' + names[missing], 'XOR the three surviving shards to obtain ' + hex(rebuilt) + '.')
    }
    const restored = shards.slice(0, 3)
    return log.finish({ 'Missing shards': lost.length, Recovery: lost.length < 2 ? 'Complete' : 'Insufficient parity', 'Readable data shards': restored.filter(Boolean).length, 'Decoded data': restored.every(Boolean) ? restored.map(shard => hex(shard!)).join(' / ') : 'Incomplete' },
      'One parity equation per byte resolves a single known erasure, including loss of parity itself. The model assumes the surviving bytes are correct.')
  },
}

export const encoding: Experiment[] = [
  huffman, lz77, lzw, transform, mtf, rice, varint, arithmetic, timestamps, packing, unicode, hamming, erasure,
]
