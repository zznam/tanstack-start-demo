import { control, trace } from './model.ts'
import type { Experiment } from './types.ts'

const tau = 2 * Math.PI
const rounded = (x: number) => Number(x.toFixed(6)) || 0
const meanSquare = (xs: number[]) => xs.reduce((sum, x) => sum + x * x, 0) / xs.length

function toneAmplitude(samples: number[], bin: number) {
  let real = 0
  let imaginary = 0
  samples.forEach((sample, n) => {
    const angle = (tau * bin * n) / samples.length
    real += sample * Math.cos(angle)
    imaginary -= sample * Math.sin(angle)
  })
  const factor = bin === 0 || bin * 2 === samples.length ? 1 : 2
  return (Math.hypot(real, imaginary) * factor) / samples.length
}

const alias: Experiment = {
  id: 'sampled-tone-alias',
  title: 'Tone folding under sampling',
  question: 'Which frequency is visible after a cosine is sampled for one second?',
  controls: [control('hz', 'Input tone (Hz)', 0, 64, 21), control('rate', 'Samples per second', 8, 32, 16)],
  run({ hz, rate }) {
    const t = trace()
    const samples = Array.from({ length: rate }, (_, n) => Math.cos((tau * hz * n) / rate))
    let best = 0
    let peak = -1
    for (let k = 0; k <= Math.floor(rate / 2); k++) {
      const amplitude = toneAmplitude(samples, k)
      if (amplitude > peak) {
        best = k
        peak = amplitude
      }
      t.record(
        'Measure bin ' + k + ' Hz',
        'Project the samples onto sine and cosine. Recovered amplitude ' + rounded(amplitude) + '.',
      )
    }
    return t.finish(
      { 'Observed tone (Hz)': best, 'Peak amplitude': rounded(peak), 'Nyquist frequency (Hz)': rate / 2 },
      'A one-second record gives integer-Hz bins. Frequencies related by reflection around Nyquist or by a whole sample rate produce the same cosine samples.',
    )
  },
}

const leakage: Experiment = {
  id: 'windowed-spectral-leakage',
  title: 'Windowing and spectral leakage',
  question: 'Where does the energy of a complex tone go when its cycles do not fit an analysis frame?',
  controls: [
    control('quarter', 'Offset from bin 4 (quarter bins)', 0, 4, 2),
    control('hann', 'Window (0 rectangular, 1 periodic Hann)', 0, 1, 0),
  ],
  run({ quarter, hann }) {
    const t = trace()
    const n = 32
    const cycles = 4 + quarter / 4
    const power = Array.from({ length: n }, (_, bin) => {
      let re = 0,
        im = 0
      for (let i = 0; i < n; i++) {
        const weight = hann ? (1 - Math.cos((tau * i) / n)) / 2 : 1
        const angle = (tau * (cycles - bin) * i) / n
        re += weight * Math.cos(angle)
        im += weight * Math.sin(angle)
      }
      return re * re + im * im
    })
    const total = power.reduce((a, b) => a + b, 0)
    const center = Math.round(cycles)
    const near = power.slice(center - 1, center + 2).reduce((a, b) => a + b, 0)
    for (let k = center - 2; k <= center + 2; k++)
      t.record('Analyze bin ' + k, rounded((100 * power[k]) / total) + '% of the windowed spectrum energy.')
    return t.finish(
      {
        'Strongest bin energy (%)': rounded((100 * Math.max(...power)) / total),
        'Outside three central bins (%)': rounded((100 * (total - near)) / total),
        'Cycles per frame': cycles,
      },
      'The 32-bin DFT measures a complex tone with positive rotation. The central band includes the closest integer bin and its two neighbors. Half-bin ties use the higher bin.',
    )
  },
}

const quantize: Experiment = {
  id: 'pcm-quantizer-clipping',
  title: 'PCM quantization and overload',
  question: 'What happens to a sinusoid when a symmetric PCM quantizer runs out of levels or clips its input?',
  controls: [control('bits', 'Word size (bits)', 2, 10, 4), control('gain', 'Input amplitude (%)', 25, 180, 125)],
  run({ bits, gain }) {
    const t = trace()
    const scale = 2 ** (bits - 1) - 1
    let clipped = 0
    const errors: number[] = []
    for (let n = 0; n < 16; n++) {
      const x = (gain / 100) * Math.sin((tau * n) / 16)
      if (Math.abs(x) > 1) clipped++
      const limited = Math.max(-1, Math.min(1, x))
      const code = Math.sign(limited) * Math.round(Math.abs(limited) * scale)
      errors.push(x - code / scale)
      t.record(
        'Encode sample ' + n,
        'Input ' + rounded(x) + ', code ' + code + ', reconstructed amplitude ' + rounded(code / scale) + '.',
      )
    }
    return t.finish(
      {
        'Clipped samples': clipped,
        'RMS total error': rounded(Math.sqrt(meanSquare(errors))),
        'Available levels': 2 * scale + 1,
      },
      'The symmetric mid-tread quantizer reserves one signed code. It rounds half steps away from zero. Total error compares reconstructed samples with the original input, including overload.',
    )
  },
}

const echo: Experiment = {
  id: 'echo-impulse-convolution',
  title: 'Echo from an impulse response',
  question: 'How do delayed, scaled copies of a short sound overlap in a linear convolution?',
  controls: [
    control('delay', 'Echo delay (samples)', 1, 6, 2),
    control('reflection', 'Reflection amplitude (%)', -100, 100, 50),
  ],
  run({ delay, reflection }) {
    const t = trace()
    const input = [1, 0.5, -1, 0.25, 0.5]
    const output = Array.from({ length: input.length + delay }, (_, n) => {
      const dry = input[n] ?? 0
      const wet = ((input[n - delay] ?? 0) * reflection) / 100
      t.record(
        'Convolve sample ' + n,
        'Direct ' + dry + ' plus reflected ' + rounded(wet) + ' gives ' + rounded(dry + wet) + '.',
      )
      return dry + wet
    })
    return t.finish(
      {
        'Peak amplitude': rounded(Math.max(...output.map(Math.abs))),
        'Output energy': rounded(output.reduce((sum, x) => sum + x * x, 0)),
        Waveform: output.map(rounded).join(', '),
      },
      'The impulse response contains a direct tap and a delayed reflection. Both ends are zero-padded. Negative reflection amplitudes can cancel part of the direct signal.',
    )
  },
}

const lowpass: Experiment = {
  id: 'one-pole-step-response',
  title: 'One-pole filter settling',
  question: 'How quickly does a first-order smoother track a step from zero to one?',
  controls: [control('alpha', 'New sample weight (%)', 5, 100, 25), control('length', 'Observed samples', 1, 20, 10)],
  run({ alpha, length }) {
    const t = trace()
    let y = 0,
      first = 0
    for (let n = 1; n <= length; n++) {
      const delta = (alpha / 100) * (1 - y)
      y += delta
      if (!first && y >= 0.9) first = n
      t.record('Update sample ' + n, 'Move ' + rounded(delta) + ' toward the step. Filter output ' + rounded(y) + '.')
    }
    return t.finish(
      {
        'Final output': rounded(y),
        'First sample at 90%': first || 'Beyond observation',
        'Remaining step error': rounded(1 - y),
      },
      'An initially silent one-pole filter retains a fixed fraction of the previous error at each sample. The 90% crossing uses the unrounded output.',
    )
  },
}

const decimate: Experiment = {
  id: 'fir-before-decimation',
  title: 'Anti-alias filtering before decimation',
  question: 'How much of a high tone folds into the output after filtering and downsampling two to one?',
  controls: [control('hz', 'Input tone (Hz)', 9, 15, 12), control('stages', 'Two-tap averaging stages', 0, 6, 2)],
  run({ hz, stages }) {
    const t = trace()
    let period = Array.from({ length: 32 }, (_, i) => Math.cos((tau * hz * i) / 32))
    t.record('Sample periodic tone', 'One second at 32 samples per second, input frequency ' + hz + ' Hz.')
    for (let j = 0; j < stages; j++) {
      const previous = period
      period = previous.map((x, i) => (x + previous[(i + 31) % 32]) / 2)
      t.record(
        'Filter stage ' + (j + 1),
        'Average each sample with its previous periodic neighbor. Tone amplitude ' +
          rounded(toneAmplitude(period, hz)) +
          '.',
      )
    }
    const down = period.filter((_, i) => i % 2 === 0)
    const folded = 16 - hz
    const amplitude = toneAmplitude(down, folded)
    t.record('Keep even samples', 'The 16 Hz output sample rate folds the residual tone to ' + folded + ' Hz.')
    return t.finish(
      {
        'Alias frequency (Hz)': folded,
        'Residual amplitude': rounded(amplitude),
        'Residual power (%)': rounded(100 * amplitude ** 2),
      },
      'Each two-tap FIR stage attenuates high frequencies before decimation. Periodic input removes start-up transients. Power is relative to the original unit-amplitude cosine.',
    )
  },
}

const pitch: Experiment = {
  id: 'periodic-pulse-autocorrelation',
  title: 'Pitch ambiguity in autocorrelation',
  question: 'When does a second pulse convince a period detector that the fundamental is an octave higher?',
  controls: [
    control('half', 'Half-period spacing (samples)', 2, 8, 4),
    control('pulse', 'Second pulse amplitude (%)', 0, 100, 70),
  ],
  run({ half, pulse }) {
    const t = trace()
    const length = 2 * half
    const cycle = Array<number>(length).fill(0)
    cycle[0] = 1
    cycle[half] = pulse / 100
    const energy = cycle.reduce((sum, x) => sum + x * x, 0)
    let first = length,
      halfScore = 0
    for (let lag = 1; lag <= length; lag++) {
      const score = cycle.reduce((sum, x, i) => sum + x * cycle[(i + lag) % length], 0) / energy
      if (lag === half) halfScore = score
      if (score >= 0.9) first = Math.min(first, lag)
      t.record(
        'Correlate lag ' + lag,
        'Normalized periodic correlation ' +
          rounded(score) +
          (score >= 0.9 ? ' meets the 0.9 threshold.' : ' is below 0.9.'),
      )
    }
    return t.finish(
      {
        'Detected period (samples)': first,
        'Detected pitch (Hz)': rounded(8000 / first),
        'Half-period correlation': rounded(halfScore),
      },
      'For this ideal periodic pulse train at 8 kHz, choose the first positive lag reaching 90% of zero-lag autocorrelation. Equal pulses genuinely repeat after half the original period.',
    )
  },
}

const overlap: Experiment = {
  id: 'overlap-add-window-gain',
  title: 'Overlap-add reconstruction gain',
  question: 'Can a stream of windowed frames reconstruct a constant signal with a single gain correction?',
  controls: [
    control('hop', 'Frame hop (samples)', 1, 8, 4),
    control('window', 'Window (0 rectangular, 1 periodic Hann)', 0, 1, 1),
  ],
  run({ hop, window }) {
    const t = trace()
    const weights = Array.from({ length: 8 }, (_, i) => (window ? (1 - Math.cos((tau * i) / 8)) / 2 : 1))
    const sums = Array<number>(hop).fill(0)
    for (const [i, w] of weights.entries()) sums[i % hop] += w
    sums.forEach((sum, phase) =>
      t.record(
        'Reconstruct phase ' + phase,
        'Window positions spaced ' + hop + ' samples apart contribute a combined gain of ' + rounded(sum) + '.',
      ),
    )
    const ripple = Math.max(...sums) - Math.min(...sums)
    return t.finish(
      {
        'Gain ripple': rounded(ripple),
        'Uncovered phases': sums.filter((g) => g < 1e-12).length,
        'Constant overlap-add': ripple < 1e-12 ? 'Yes' : 'No',
        'Phase gains': sums.map(rounded).join(', '),
      },
      'This steady-state reconstruction applies one window per eight-sample frame. A constant nonzero overlap sum allows a single normalization factor for every output phase.',
    )
  },
}

const resample: Experiment = {
  id: 'rational-rate-phase-accumulator',
  title: 'Rational resampling phases',
  question: 'Which source samples and fractional phases are used when a short clip changes sample rate?',
  controls: [control('up', 'Output rate numerator', 1, 6, 3), control('down', 'Output rate denominator', 1, 6, 2)],
  run({ up, down }) {
    const t = trace()
    const input = [0, 4, -2, 6, 0]
    const phases = new Set<number>()
    const output: number[] = []
    for (let tick = 0; tick <= (input.length - 1) * up; tick += down) {
      const left = Math.floor(tick / up)
      const rem = tick % up
      const right = Math.min(left + 1, input.length - 1)
      const value = input[left] + ((input[right] - input[left]) * rem) / up
      phases.add(rem)
      output.push(value)
      t.record(
        'Emit sample ' + (output.length - 1),
        'Source index ' +
          left +
          ', fractional phase ' +
          rem +
          '/' +
          up +
          ', interpolated amplitude ' +
          rounded(value) +
          '.',
      )
    }
    return t.finish(
      {
        'Output samples': output.length,
        'Distinct phases used': phases.size,
        Waveform: output.map(rounded).join(', '),
      },
      'An integer accumulator advances by the denominator on a grid subdivided by the numerator. Linear interpolation uses only times inside the clip. This teaching converter has no separate anti-alias filter.',
    )
  },
}

const haar: Experiment = {
  id: 'haar-detail-shrinkage',
  title: 'Haar wavelet detail shrinkage',
  question: 'How does soft-thresholding the detail coefficients change a noisy step after reconstruction?',
  controls: [
    control('levels', 'Decomposition levels', 1, 3, 2),
    control('threshold', 'Soft threshold (quarter units)', 0, 12, 4),
  ],
  run({ levels, threshold }) {
    const t = trace()
    const clean = [2, 2, 2, 2, 6, 6, 6, 6]
    let values = [3, 1, 3, 1, 7, 5, 7, 5]
    const details: number[][] = []
    let removed = 0
    for (let level = 0; level < levels; level++) {
      const means: number[] = [],
        detail: number[] = []
      for (let i = 0; i < values.length; i += 2) {
        const d = (values[i] - values[i + 1]) / 2
        const shrunk = Math.sign(d) * Math.max(0, Math.abs(d) - threshold / 4)
        if (d !== 0 && shrunk === 0) removed++
        means.push((values[i] + values[i + 1]) / 2)
        detail.push(shrunk)
      }
      t.record(
        'Analyze level ' + (level + 1),
        'Pairwise means ' + means.join(', ') + '. Retained half-differences ' + detail.join(', ') + '.',
      )
      values = means
      details.push(detail)
    }
    for (const band of details.reverse()) {
      values = values.flatMap((m, i) => [m + band[i], m - band[i]])
      t.record('Synthesize ' + values.length + ' samples', 'Reconstruction ' + values.join(', ') + '.')
    }
    return t.finish(
      {
        'Clean-reference RMS error': rounded(Math.sqrt(meanSquare(values.map((x, i) => x - clean[i])))),
        'Nonzero coefficients removed': removed,
        Reconstruction: values.join(', '),
      },
      'Each Haar pair stores its mean and half-difference. Soft-thresholding acts on details at every selected level. The known step reference makes loss of signal detail measurable.',
    )
  },
}

const cancellation: Experiment = {
  id: 'lms-reference-cancellation',
  title: 'Adaptive reference-noise cancellation',
  question: 'How quickly can a one-tap least-mean-squares filter learn an unknown gain from a noise reference?',
  controls: [control('step', 'Learning rate (%)', 5, 150, 50), control('training', 'Training samples', 1, 12, 5)],
  run({ step, training }) {
    const t = trace()
    const gain = 0.75
    let weight = 0
    for (let n = 0; n < training; n++) {
      const ref = n % 2 ? -1 : 1
      const error = gain * ref - weight * ref
      weight += (step / 100) * error * ref
      t.record(
        'Train sample ' + (n + 1),
        'Reference ' + ref + ', prediction error ' + rounded(error) + ', updated coefficient ' + rounded(weight) + '.',
      )
    }
    const clean = [0.2, 0.4, 0.1, -0.3]
    const reference = [1, -1, -1, 1]
    const recovered = clean.map((x, i) => x + (gain - weight) * reference[i])
    t.record('Freeze coefficient for evaluation', 'Recovered samples ' + recovered.map(rounded).join(', ') + '.')
    return t.finish(
      {
        'Learned coefficient': rounded(weight),
        'Held-out residual RMS': rounded(Math.sqrt(meanSquare(recovered.map((x, i) => x - clean[i])))),
        'True coupling': gain,
      },
      'Training uses a noise-only interval with a unit-magnitude reference. During evaluation the coefficient stays fixed while desired audio is present. A learning rate above one can overshoot.',
    )
  },
}

const stereo: Experiment = {
  id: 'mid-side-fold-down',
  title: 'Mid-side stereo and mono cancellation',
  question: 'How does the phase difference between stereo channels affect the signal heard in mono?',
  controls: [
    control('phase', 'Right channel phase (degrees)', 0, 180, 90),
    control('right', 'Right channel amplitude (%)', 0, 100, 100),
  ],
  run({ phase, right }) {
    const t = trace()
    const mid: number[] = [],
      side: number[] = []
    let error = 0
    for (let i = 0; i < 16; i++) {
      const left = Math.cos((tau * i) / 16)
      const r = (right / 100) * Math.cos((tau * i) / 16 + (phase * Math.PI) / 180)
      const m = (left + r) / 2,
        s = (left - r) / 2
      mid.push(m)
      side.push(s)
      error = Math.max(error, Math.abs(m + s - left), Math.abs(m - s - r))
      if (i % 4 === 0)
        t.record(
          'Transform sample ' + i,
          'Left/right ' +
            rounded(left) +
            ', ' +
            rounded(r) +
            ' become mid/side ' +
            rounded(m) +
            ', ' +
            rounded(s) +
            '.',
        )
    }
    return t.finish(
      {
        'Mono RMS': rounded(Math.sqrt(meanSquare(mid))),
        'Side RMS': rounded(Math.sqrt(meanSquare(side))),
        'Stereo reconstruction error': rounded(error),
      },
      'Mono playback uses the mid channel. Keeping both mid and side permits exact stereo reconstruction up to floating-point roundoff, including when equal out-of-phase tones cancel in mono.',
    )
  },
}

const compressor: Experiment = {
  id: 'compressor-gain-envelope',
  title: 'Compressor attack and release',
  question: 'How do gain-reduction ballistics affect a loud burst followed by quieter audio?',
  controls: [
    control('attack', 'Attack adjustment per block (%)', 10, 100, 50),
    control('release', 'Release adjustment per block (%)', 10, 100, 25),
  ],
  run({ attack, release }) {
    const t = trace()
    const db = [-24, -18, 0, 0, 0, -24, -24, -24]
    let reduction = 0,
      peak = -Infinity,
      deepest = 0
    for (const [i, level] of db.entries()) {
      const target = Math.max(0, level - -12) * (1 - 1 / 4)
      const adjustment = target > reduction ? attack : release
      reduction += (adjustment / 100) * (target - reduction)
      const output = level - reduction
      peak = Math.max(peak, output)
      deepest = Math.max(deepest, reduction)
      t.record(
        'Process block ' + (i + 1),
        'Input ' +
          level +
          ' dBFS, target reduction ' +
          target +
          ' dB, applied ' +
          rounded(reduction) +
          ' dB, output ' +
          rounded(output) +
          ' dBFS.',
      )
    }
    return t.finish(
      {
        'Highest output (dBFS)': rounded(peak),
        'Deepest reduction (dB)': rounded(deepest),
        'Final reduction (dB)': rounded(reduction),
      },
      'The hard-knee static curve uses a −12 dBFS threshold and 4:1 ratio. Each block moves the gain reduction toward that target in dB with separate attack and release fractions.',
    )
  },
}

export const signals: Experiment[] = [
  alias,
  leakage,
  quantize,
  echo,
  lowpass,
  decimate,
  pitch,
  overlap,
  resample,
  haar,
  cancellation,
  stereo,
  compressor,
]
