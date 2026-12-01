import assert from 'node:assert/strict'
import test from 'node:test'
import { encoding } from '../src/utils/workbench/encoding.ts'

function metrics(id: string, values: Record<string, number>) {
  const experiment = encoding.find(item => item.id === id)
  assert.ok(experiment, id)
  const report = experiment.run(values)
  return Object.fromEntries(report.metrics.map(metric => [metric.label, metric.value]))
}

test('canonical Huffman payloads attain the optimal merge cost and decode from a prefix-free code', () => {
  for (let a = 0; a <= 8; a++) for (let d = 0; d <= 8; d++) {
    const m = metrics('canonical-huffman-codes', { a, d })
    const weights = [4 + a, 2, 1, 1 + d]
    let optimal = 0
    while (weights.length > 1) {
      weights.sort((x, y) => x - y)
      const [x, y] = weights.splice(0, 2)
      optimal += x + y
      weights.push(x + y)
    }
    assert.equal(m['Payload bits'], optimal)
    const codes = String(m.Codebook).split(', ').map(pair => pair.split('=')[1])
    assert.ok(codes.every(prefix => codes.every(code => prefix === code || !code.startsWith(prefix))))
    assert.equal(new Set(codes).size, 4)
    assert.equal(m.Decoded, 'ABACABAD' + 'A'.repeat(a) + 'D'.repeat(d))
  }
  assert.equal(metrics('canonical-huffman-codes', { a: 4, d: 0 }).Codebook, 'A=0, B=10, C=110, D=111')
})

test('LZ77 decodes overlapping copies and finds no matches before the history window reaches repeats', () => {
  for (let window = 1; window <= 8; window++) for (let minimum = 2; minimum <= 4; minimum++) {
    const m = metrics('lz77-sliding-matches', { window, minimum })
    assert.equal(m.Decoded, 'ABCABCABCABXABX')
    if (window < 3) assert.equal(m.Tokens, 15)
    if (window >= 3 && minimum === 3) {
      assert.equal(m.Tokens, 6)
      assert.equal(m.Backreferences, 2)
    }
  }
})

test('LZW encoder and decoder stay synchronized across dictionary saturation and the missing-next-code case', () => {
  for (let symbols = 4; symbols <= 16; symbols++) for (let capacity = 3; capacity <= 12; capacity++) {
    const m = metrics('lzw-dictionary-growth', { symbols, capacity })
    assert.equal(m.Decoded, 'ABABABAABABABBBA'.slice(0, symbols))
    assert.ok(Number(m['Final dictionary size']) <= capacity)
    assert.ok(String(m.Codes).split(', ').every(code => Number(code) < capacity))
  }
  const forward = metrics('lzw-dictionary-growth', { symbols: 7, capacity: 8 })
  assert.equal(forward.Codes, '0, 1, 2, 4')
  assert.equal(forward['Inferred phrases'], 1)
})

test('BWT preserves the sentinel and multiset and inverts every supported cyclic block', () => {
  for (let word = 1; word <= 3; word++) for (let copies = 1; copies <= 2; copies++) {
    const m = metrics('burrows-wheeler-block', { word, copies })
    const source = ['BANANA', 'PANAMA', 'MISSISSIPPI'][word - 1].repeat(copies)
    assert.equal(m.Decoded, source)
    assert.deepEqual([...String(m['Last column'])].sort(), [...source + '$'].sort())
  }
  const banana = metrics('burrows-wheeler-block', { word: 1, copies: 1 })
  assert.equal(banana['Last column'], 'ANNB$AA')
  assert.equal(banana['Original row'], 4)
})

test('move-to-front grouping yields repeated zero ranks and starting alphabet is shared by both ends', () => {
  for (const group of [0, 1]) for (const reverse of [0, 1]) {
    const m = metrics('move-to-front-ranks', { group, reverse })
    assert.equal(m.Decoded, group ? 'AAAAABBCDRR' : 'ABRACADABRA')
    const ranks = String(m.Ranks).split(', ').map(Number)
    assert.equal(ranks[0], reverse ? 4 : 0)
    assert.equal(m['Zero ranks'], ranks.filter(v => v === 0).length)
    if (group) assert.ok(Number(m['Zero ranks']) >= 6)
  }
})

test('Rice code lengths equal quotient plus stop bit plus remainder width across all parameters', () => {
  for (let k = 0; k <= 4; k++) for (let tail = 0; tail <= 24; tail++) {
    const values = [0, 1, 2, 3, tail]
    const m = metrics('rice-quotient-remainder', { k, tail })
    assert.equal(m.Decoded, values.join(', '))
    assert.equal(m['Payload bits'], values.reduce((sum, v) => sum + Math.floor(v / 2 ** k) + 1 + k, 0))
  }
  assert.equal(metrics('rice-quotient-remainder', { k: 0, tail: 1 }).Codewords, '0 · 10 · 110 · 1110 · 10')
})

test('ZigZag signed LEB128 round trips every model value and changes length at its signed boundary', () => {
  for (let coefficient = -96; coefficient <= 96; coefficient++) for (let shift = 0; shift <= 3; shift++) {
    const m = metrics('zigzag-varint-bytes', { coefficient, shift })
    const value = coefficient * 16 ** shift
    assert.equal(m.Decoded, value)
    const wire = String(m['Encoded bytes']).split(' ').map(byte => parseInt(byte, 16))
    assert.equal(wire.length, m['Byte count'])
    assert.ok(wire.slice(0, -1).every(byte => byte >= 128))
    assert.ok(wire.at(-1)! < 128)
  }
  for (const [coefficient, expected] of [[-65, '81 01'], [-64, '7F'], [-1, '01'], [0, '00'], [63, '7E'], [64, '80 01']] as const) {
    assert.equal(metrics('zigzag-varint-bytes', { coefficient, shift: 0 })['Encoded bytes'], expected)
  }
})

test('arithmetic tags select an interior-or-left-endpoint binary point using the shortest nonempty length', () => {
  for (let weight = 1; weight <= 3; weight++) for (let pattern = 1; pattern <= 3; pattern++) {
    const m = metrics('arithmetic-interval-tag', { weight, pattern })
    const source = ['AAAAA', 'ABABA', 'BBBBA'][pattern - 1]
    let lower = 0
    let width = 1
    for (const symbol of source) {
      if (symbol === 'B') lower += width * weight / 4
      width *= (symbol === 'A' ? weight : 4 - weight) / 4
    }
    const bitCount = Number(m['Tag bits'])
    const point = parseInt(String(m['Binary tag']), 2) / 2 ** bitCount
    assert.ok(lower <= point && point < lower + width)
    for (let bits = 1; bits < bitCount; bits++) assert.ok(Math.ceil(lower * 2 ** bits) / 2 ** bits >= lower + width)
    assert.equal(m.Decoded, source)
  }
})

test('delta-of-delta timestamp payload stores constant intervals in one bit each and restores every time', () => {
  for (let period = 5; period <= 12; period++) for (let jitter = 0; jitter <= 4; jitter++) {
    const m = metrics('timestamp-delta-of-delta', { period, jitter })
    assert.equal(m['Payload bits'], jitter ? 18 : 6)
    const offsets = [0, 0, 0, 1, 1, 1, 2, 3]
    const times = offsets.map((extra, i) => 1000 + i * period + extra * jitter)
    assert.equal(m['Restored times (ms)'], times.join(', '))
  }
})

test('frame-of-reference packing spans bytes and gives constant blocks a zero-width payload', () => {
  for (let base = 0; base <= 31; base++) for (let spread = 0; spread <= 8; spread++) {
    const m = metrics('frame-of-reference-packing', { base, spread })
    const width = Math.ceil(Math.log2(2 * spread + 1))
    assert.equal(m['Bits per value'], width)
    assert.equal(m['Payload bytes'], Math.ceil(6 * width / 8))
    assert.equal(m.Decoded, [0, 1, 2, 1, 0, 2].map(n => base + n * spread).join(', '))
  }
  assert.equal(metrics('frame-of-reference-packing', { base: 0, spread: 3 })['Wire payload'], '0F 31 80')
  assert.equal(metrics('frame-of-reference-packing', { base: 19, spread: 0 })['Wire payload'], 'Empty')
})

test('UTF-8 scalar encodings match the platform and reject surrogates and out-of-range values', () => {
  const encoder = new TextEncoder()
  for (let band = 1; band <= 5; band++) for (let offset = 0; offset <= 8; offset++) {
    const cp = [0x7c, 0x7fc, 0xd7fc, 0xfffc, 0x10fffc][band - 1] + offset
    const m = metrics('utf8-scalar-encoding', { band, offset })
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      assert.equal(m.Decoded, 'Invalid scalar')
      assert.equal(m['Byte length'], 0)
    } else {
      const bytes = encoder.encode(String.fromCodePoint(cp))
      assert.equal(m.Bytes, Buffer.from(bytes).toString('hex').toUpperCase().match(/../g)!.join(' '))
      assert.equal(m['Byte length'], bytes.length)
      assert.equal(m.Decoded, 'U+' + cp.toString(16).toUpperCase().padStart(4, '0'))
    }
  }
})

test('extended Hamming corrects every single-bit error and detects every distinct pair for each nibble', () => {
  for (let data = 0; data <= 15; data++) for (let flip1 = 0; flip1 <= 8; flip1++) for (let flip2 = 0; flip2 <= 8; flip2++) {
    const m = metrics('hamming-secded-word', { data, flip1, flip2 })
    const distinct = Number(Boolean(flip1)) + Number(Boolean(flip2))
    const flips = flip1 === flip2 ? 0 : distinct
    assert.equal(m.Outcome, ['Clean', 'Single error corrected', 'Double error detected'][flips])
    assert.equal(m.Decoded, flips < 2 ? data : 'Unavailable')
    assert.equal(m['Corrected position'], flips === 1 ? flip1 || flip2 : 0)
  }
})

test('XOR parity reconstructs any one erased shard and reports insufficient parity for two or more', () => {
  for (let seed = 0; seed <= 7; seed++) {
    const original = metrics('xor-erasure-parity', { mask: 0, seed })['Decoded data']
    for (let mask = 0; mask <= 15; mask++) {
      const m = metrics('xor-erasure-parity', { mask, seed })
      const erased = mask.toString(2).replaceAll('0', '').length
      assert.equal(m['Missing shards'], erased)
      assert.equal(m.Recovery, erased < 2 ? 'Complete' : 'Insufficient parity')
      assert.equal(m['Decoded data'], erased < 2 ? original : 'Incomplete')
    }
  }
})
