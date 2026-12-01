import assert from 'node:assert/strict'
import test from 'node:test'
import { signals } from '../src/utils/workbench/signals.ts'

function run(id: string, values: Record<string, number>) {
  const model = signals.find((item) => item.id === id)!
  return Object.fromEntries(model.run(values).metrics.map(({ label, value }) => [label, value]))
}
function near(actual: string | number, expected: number) {
  assert.equal(typeof actual, 'number')
  assert.ok(Math.abs(Number(actual) - expected) <= 0.00000051, 'Expected ' + actual + ' to approximate ' + expected)
}

test('frequency folding agrees with integer reflection including DC and odd-rate Nyquist neighbors', () => {
  for (const rate of [8, 15, 16, 31, 32])
    for (let hz = 0; hz <= 64; hz++) {
      const result = run('sampled-tone-alias', { rate, hz })
      assert.equal(result['Observed tone (Hz)'], Math.min(hz % rate, rate - (hz % rate)))
      assert.equal(result['Peak amplitude'], 1)
    }
})

test('the Hann window concentrates an off-grid tone inside three bins and spreads an on-grid tone over three', () => {
  const leakage = (quarter: number, hann: number) => run('windowed-spectral-leakage', { quarter, hann })
  assert.equal(leakage(0, 0)['Strongest bin energy (%)'], 100)
  near(leakage(0, 1)['Strongest bin energy (%)'], (100 * 2) / 3)
  assert.equal(leakage(0, 1)['Outside three central bins (%)'], 0)
  assert.ok(Number(leakage(2, 0)['Outside three central bins (%)']) > 14)
  assert.ok(Number(leakage(2, 1)['Outside three central bins (%)']) < 3)
})

test('PCM levels resolve quiet tones but cannot recover input peaks above full scale', () => {
  const pcm = (bits: number, gain: number) => run('pcm-quantizer-clipping', { bits, gain })
  assert.equal(pcm(2, 100)['Available levels'], 3)
  assert.equal(pcm(2, 100)['Clipped samples'], 0)
  assert.ok(Number(pcm(10, 100)['RMS total error']) < 0.001)
  assert.equal(pcm(10, 125)['Clipped samples'], 6)
  assert.ok(Number(pcm(10, 125)['RMS total error']) > 0.1)
})

test('an inverted reflection cancels direct sound and a separated echo doubles energy', () => {
  const echo = (delay: number, reflection: number) => run('echo-impulse-convolution', { delay, reflection })
  assert.equal(echo(1, -100).Waveform, '1, -0.5, -1.5, 1.25, 0.25, -0.5')
  assert.equal(echo(6, 100)['Output energy'], 2 * (1 + 0.25 + 1 + 0.0625 + 0.25))
})

test('the one-pole step response obeys its geometric error law', () => {
  for (const alpha of [5, 25, 90, 100])
    for (const length of [1, 9, 20]) {
      const result = run('one-pole-step-response', { alpha, length })
      const remaining = (1 - alpha / 100) ** length
      near(result['Final output'], 1 - remaining)
      near(result['Remaining step error'], remaining)
      const crossing = Array.from({ length }, (_, i) => i + 1).find((n) => 1 - (1 - alpha / 100) ** n >= 0.9)
      assert.equal(result['First sample at 90%'], crossing ?? 'Beyond observation')
    }
})

test('decimator alias amplitude equals the cascaded two-tap frequency response', () => {
  for (let hz = 9; hz <= 15; hz++)
    for (let stages = 0; stages <= 6; stages++) {
      const result = run('fir-before-decimation', { hz, stages })
      assert.equal(result['Alias frequency (Hz)'], 16 - hz)
      near(result['Residual amplitude'], Math.cos((Math.PI * hz) / 32) ** stages)
    }
})

test('the octave candidate crosses the periodic autocorrelation threshold as its pulse strengthens', () => {
  for (const pulse of [0, 60, 63, 100]) {
    const result = run('periodic-pulse-autocorrelation', { half: 4, pulse })
    const r = pulse / 100
    near(result['Half-period correlation'], (2 * r) / (1 + r * r))
    assert.equal(result['Detected period (samples)'], pulse < 63 ? 8 : 4)
  }
})

test('half-overlapped Hann frames reconstruct a constant while disjoint Hann frames leave sample gaps', () => {
  const gain = (hop: number, window: number) => run('overlap-add-window-gain', { hop, window })
  assert.equal(gain(4, 1)['Phase gains'], '1, 1, 1, 1')
  assert.equal(gain(8, 1)['Uncovered phases'], 1)
  assert.equal(gain(3, 0)['Phase gains'], '3, 3, 2')
  assert.equal(gain(3, 0)['Constant overlap-add'], 'No')
})

test('rational resampling reduces equivalent ratios and includes the terminal sample only on its time grid', () => {
  const rate = (up: number, down: number) => run('rational-rate-phase-accumulator', { up, down })
  assert.deepEqual(rate(3, 2), rate(6, 4))
  assert.equal(rate(1, 1).Waveform, '0, 4, -2, 6, 0')
  assert.equal(rate(1, 3).Waveform, '0, 6')
  assert.equal(rate(2, 1).Waveform, '0, 2, 4, 1, -2, 2, 6, 3, 0')
})

test('Haar synthesis inverts the transform at zero threshold and exposes loss of a coarse step', () => {
  const shrink = (levels: number, threshold: number) => run('haar-detail-shrinkage', { levels, threshold })
  for (const levels of [1, 2, 3]) assert.equal(shrink(levels, 0).Reconstruction, '3, 1, 3, 1, 7, 5, 7, 5')
  assert.equal(shrink(2, 4)['Clean-reference RMS error'], 0)
  assert.equal(shrink(3, 12).Reconstruction, '4, 4, 4, 4, 4, 4, 4, 4')
})

test('LMS coefficient error decays with a sign reversal on overshooting updates', () => {
  for (const step of [5, 50, 100, 150])
    for (const training of [1, 2, 7, 12]) {
      const result = run('lms-reference-cancellation', { step, training })
      const error = 0.75 * (1 - step / 100) ** training
      near(result['Learned coefficient'], 0.75 - error)
      near(result['Held-out residual RMS'], Math.abs(error))
    }
})

test('opposite-polarity stereo cancels in mono while mid-side inversion preserves stereo', () => {
  for (const phase of [0, 90, 180])
    for (const right of [0, 50, 100]) {
      const result = run('mid-side-fold-down', { phase, right })
      const gain = right / 100
      near(result['Mono RMS'], Math.sqrt((1 + gain * gain + 2 * gain * Math.cos((phase * Math.PI) / 180)) / 8))
      near(result['Side RMS'], Math.sqrt((1 + gain * gain - 2 * gain * Math.cos((phase * Math.PI) / 180)) / 8))
      assert.equal(result['Stereo reconstruction error'], 0)
    }
})

test('4:1 compression converges on nine decibels of gain reduction over the three loud blocks', () => {
  for (const attack of [10, 50, 100])
    for (const release of [10, 25, 100]) {
      const result = run('compressor-gain-envelope', { attack, release })
      const peakReduction = 9 * (1 - (1 - attack / 100) ** 3)
      near(result['Highest output (dBFS)'], (-9 * attack) / 100)
      near(result['Deepest reduction (dB)'], peakReduction)
      near(result['Final reduction (dB)'], peakReduction * (1 - release / 100) ** 3)
    }
})
