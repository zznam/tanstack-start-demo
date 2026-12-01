import type { Experiment, Result } from './types.ts'
import { control, report } from './model.ts'

type Trace = Result['steps']

const lexer: Experiment = {
  id: 'maximal-munch-lexer',
  title: 'Longest-match tokenization',
  question: 'How does adding a three-character operator to a grammar change the tokens produced from the same source?',
  controls: [control('length', 'Consecutive equals signs', 1, 7, 5), control('strict', 'Recognize === (0 off, 1 on)', 0, 1, 1)],
  run({ length, strict }) {
    const source = 'if ifx ' + '='.repeat(length) + ' value'
    const operators = strict ? ['=', '==', '==='] : ['=', '==']
    const tokens: string[] = []
    const steps: Trace = []
    let operatorCount = 0
    for (let at = 0; at < source.length;) {
      if (source[at] === ' ') {
        at++
        continue
      }
      const suffix = source.slice(at)
      const identifier = /^[a-z]+/.exec(suffix)?.[0]
      const matches = operators.filter(operator => suffix.startsWith(operator))
      if (identifier) matches.push(identifier)
      if (suffix.startsWith('if')) matches.push('if')
      const selected = matches.reduce((longest, candidate) => candidate.length > longest.length ? candidate : longest)
      const kind = selected === 'if' ? 'Keyword' : identifier ? 'Identifier' : 'Operator'
      if (kind === 'Operator') operatorCount++
      tokens.push(selected)
      steps.push({ at, action: kind + ' ' + selected, detail: `At character ${at}, candidates are ${[...new Set(matches)].join(', ')}. Consume ${selected.length} characters.` })
      at += selected.length
    }
    return report({ Source: source, Tokens: tokens.join(' · '), 'Operator tokens': operatorCount }, steps, 'The longest candidate wins at each position. The reserved word wins an equal-length tie with an identifier. This lexer accepts only the displayed grammar.')
  },
}

const parser: Experiment = {
  id: 'precedence-climbing-parser',
  title: 'Operator precedence parsing',
  question: 'How does parenthesizing the first sum change the syntax tree and value of an arithmetic expression?',
  controls: [control('middle', 'Second operand', 1, 9, 3), control('group', 'Group the first sum (0 off, 1 on)', 0, 1, 0)],
  run({ middle, group }) {
    const tokens = [...(group ? ['(', '2', '+', String(middle), ')'] : ['2', '+', String(middle)]), '*', '4', '-', '1']
    const precedence: Record<string, number> = { '+': 1, '-': 1, '*': 2 }
    const steps: Trace = []
    let pos = 0
    type Node = { tree: string; value: number }
    function expression(minimum: number): Node {
      const token = tokens[pos++]
      let left: Node
      if (token === '(') {
        left = expression(0)
        pos++ // All input is generated from a balanced template.
      } else {
        left = { tree: token, value: Number(token) }
      }
      while ((precedence[tokens[pos]] ?? -1) >= minimum) {
        const op = tokens[pos++]
        const right = expression(precedence[op] + 1)
        const value = op === '+' ? left.value + right.value : op === '-' ? left.value - right.value : left.value * right.value
        left = { tree: `(${left.tree} ${op} ${right.tree})`, value }
        steps.push({ at: steps.length + 1, action: `Reduce ${op}`, detail: `Construct ${left.tree} with value ${value}.` })
      }
      return left
    }
    const parsed = expression(0)
    return report({ Expression: tokens.join(' '), 'Syntax tree': parsed.tree, Value: parsed.value }, steps, 'Multiplication binds more tightly than addition and subtraction. Passing a higher minimum precedence to the right operand makes operators of equal precedence associate to the left.')
  },
}

const bindings: Experiment = {
  id: 'lexical-closure-binding',
  title: 'Lexical binding and closures',
  question: 'Which score does a closure read after its defining scope changes and a different caller shadows the same name?',
  controls: [control('shadow', 'Define a block-local score (0 off, 1 on)', 0, 1, 1), control('change', 'Increment after capturing', 1, 9, 4)],
  run({ shadow, change }) {
    const scopes = [{ name: 'outer', slots: new Map([['score', 10]]) }, { name: 'block', slots: new Map<string, number>() }]
    if (shadow) scopes[1].slots.set('score', 2)
    const steps: Trace = []
    let selected = scopes[0]
    for (const scope of [...scopes].reverse()) {
      const bound = scope.slots.has('score')
      steps.push({ at: steps.length + 1, action: `Resolve in ${scope.name}`, detail: bound ? 'Bind the closure to this score slot.' : 'No local score binding. Continue to the enclosing scope.' })
      if (bound) {
        selected = scope
        break
      }
    }
    const read = () => selected.slots.get('score')!
    const initial = read()
    selected.slots.set('score', initial + change)
    steps.push({ at: steps.length + 1, action: 'Update captured slot', detail: `The defining block increments score from ${initial} to ${read()}.` })
    const caller = new Map([['score', 99]])
    steps.push({ at: steps.length + 1, action: 'Invoke from caller', detail: `Caller has score ${caller.get('score')}. The closure reads the ${selected.name} slot and returns ${read()}.` })
    return report({ 'Captured scope': selected.name, 'Value when captured': initial, 'Closure result': read() }, steps, 'Name resolution follows enclosing lexical scopes at definition. The closure captures the selected mutable slot, so later writes to that slot are visible at invocation.')
  },
}

const propagation: Experiment = {
  id: 'constant-propagation',
  title: 'Constant propagation and folding',
  question: 'How many runtime arithmetic instructions can a compiler remove when a request argument becomes a compile-time constant?',
  controls: [control('known', 'Specialize the argument (0 off, 1 on)', 0, 1, 0), control('arg', 'Request argument', 1, 9, 4)],
  run({ known, arg }) {
    const constants = new Map<string, number>([['two', 2], ['one', 1]])
    const runtimeValues = new Map([...constants, ['arg', arg] as const])
    if (known) constants.set('arg', arg)
    const instructions = [
      { target: 'base', left: 'two', op: '+', right: 'one' },
      { target: 'scaled', left: 'arg', op: '*', right: 'base' },
      { target: 'answer', left: 'scaled', op: '+', right: 'one' },
    ]
    let folded = 0
    const steps: Trace = []
    for (const { target, left, op, right } of instructions) {
      const apply = (a: number, b: number) => op === '*' ? a * b : a + b
      const a = constants.get(left)
      const b = constants.get(right)
      const foldable = a !== undefined && b !== undefined
      if (foldable) {
        constants.set(target, apply(a, b))
        folded++
      }
      const value = foldable ? constants.get(target)! : apply(runtimeValues.get(left)!, runtimeValues.get(right)!)
      runtimeValues.set(target, value)
      steps.push({ at: steps.length + 1, action: `${foldable ? 'Fold' : 'Keep'} ${target}`, detail: `${target} = ${left} ${op} ${right}. ${foldable ? 'Both operands are known during compilation.' : 'At least one operand is known only at execution.'} Result for this run is ${value}.` })
    }
    return report({ 'Folded operations': folded, 'Runtime operations': instructions.length - folded, 'Returned value': runtimeValues.get('answer')! }, steps, 'This straight-line integer program assigns each variable once. A folded result joins the constant table and can make later instructions foldable.')
  },
}

const elimination: Experiment = {
  id: 'liveness-dead-code',
  title: 'Dead-code elimination by liveness',
  question: 'Which assignments survive when a function returns one value and optionally sends another to a diagnostic sink?',
  controls: [control('diagnostic', 'Emit diagnostic (0 off, 1 on)', 0, 1, 0), control('alternate', 'Return scratch (0 off, 1 on)', 0, 1, 0)],
  run({ diagnostic, alternate }) {
    type Instruction = { text: string; target?: string; reads: string[] }
    const code: Instruction[] = [
      { text: 'a = input + 1', target: 'a', reads: ['input'] },
      { text: 'scratch = a * 2', target: 'scratch', reads: ['a'] },
      { text: 'answer = 0', target: 'answer', reads: [] },
      { text: 'answer = a + 3', target: 'answer', reads: ['a'] },
    ]
    if (diagnostic) code.push({ text: 'emit(scratch)', reads: ['scratch'] })
    const returned = alternate ? 'scratch' : 'answer'
    code.push({ text: 'return ' + returned, reads: [returned] })
    const live = new Set<string>()
    const kept: string[] = []
    const steps: Trace = []
    for (const instruction of [...code].reverse()) {
      const { text, target, reads } = instruction
      const needed = target === undefined || live.has(target)
      if (needed) {
        if (target) live.delete(target)
        for (const read of reads) live.add(read)
        kept.unshift(text)
      }
      steps.push({ at: steps.length + 1, action: needed ? 'Keep ' + text : 'Erase ' + text, detail: `Scanning backward. Live variables before this instruction: ${[...live].join(', ') || 'none'}.` })
    }
    return report({ 'Removed instructions': code.length - kept.length, 'Remaining program': kept.join(' → ') }, steps, 'Returns and diagnostic writes are observable. A pure assignment survives only when a retained instruction still needs the value it defines.')
  },
}

const registers: Experiment = {
  id: 'linear-scan-registers',
  title: 'Linear-scan register allocation',
  question: 'When live intervals overlap, which values keep a physical register and which spill to a stack slot?',
  controls: [control('registers', 'Available registers', 1, 4, 2), control('end', 'End position of A', 3, 9, 8)],
  run({ registers, end }) {
    type Interval = { name: string; start: number; end: number }
    const intervals: Interval[] = [{ name: 'A', start: 0, end }, { name: 'B', start: 1, end: 5 }, { name: 'C', start: 2, end: 4 }, { name: 'D', start: 4, end: 7 }, { name: 'E', start: 6, end: 9 }]
    let active: (Interval & { register: number })[] = []
    const spilled: string[] = []
    const steps: Trace = []
    for (const current of intervals) {
      active = active.filter(value => value.end > current.start)
      let register = Array.from({ length: registers }, (_, n) => n + 1).find(n => active.every(value => value.register !== n))
      let decision = ''
      if (register === undefined) {
        const farthest = active.reduce((latest, item) => item.end > latest.end ? item : latest)
        if (farthest.end > current.end) {
          register = farthest.register
          active = active.filter(item => item !== farthest)
          spilled.push(farthest.name)
          decision = `Evict ${farthest.name}, which ends at ${farthest.end}. `
        } else {
          spilled.push(current.name)
          decision = 'Every active value finishes at least as early. Spill the arriving value.'
        }
      }
      if (register !== undefined) {
        active.push({ ...current, register })
        decision += `Use register R${register}.`
      }
      steps.push({ at: current.start, action: `Allocate ${current.name}`, detail: `Live interval [${current.start}, ${current.end}). ${decision}` })
    }
    return report({ 'Spilled values': spilled.length, 'Spill order': spilled.join(' → ') || 'None' }, steps, 'Half-open intervals release a register at their end. When the pool is full, spilling the value that ends latest preserves registers for shorter intervals. This model counts spills and omits reload insertion.')
  },
}

const ssa: Experiment = {
  id: 'ssa-loop-phi',
  title: 'Loop-carried SSA phi nodes',
  question: 'How do three phi nodes select initial and loop-carried values when a loop generates a Fibonacci sequence?',
  controls: [control('iterations', 'Loop iterations', 0, 9, 5), control('seed', 'Second seed', 1, 6, 1)],
  run({ iterations, seed }) {
    let incoming = { i: 0, a: 0, b: seed }
    let predecessor = 'entry'
    const steps: Trace = []
    while (true) {
      const { i, a, b } = incoming
      steps.push({ at: i, action: `Select ${predecessor} operands`, detail: `Header phi values are i=${i}, a=${a}, b=${b}. ${i < iterations ? 'Branch to the loop body.' : 'Exit with a.'}` })
      if (i >= iterations) break
      incoming = { i: i + 1, a: b, b: a + b }
      predecessor = 'backedge'
    }
    return report({ 'Returned a': incoming.a, 'Final b': incoming.b, 'Header evaluations': steps.length }, steps, 'A phi node selects its operand by incoming control-flow edge. The body computes every backedge operand from the same previous header values.')
  },
}

type StackOp = { op: 'push'; value: number } | { op: 'input' | 'dup' | 'drop' | 'add' | 'mul' }

function evaluateStack(code: StackOp[], input: number): number {
  const stack: number[] = []
  for (const instruction of code) {
    switch (instruction.op) {
      case 'input': stack.push(input); break
      case 'push': stack.push(instruction.value); break
      case 'dup': stack.push(stack[stack.length - 1]); break
      case 'drop': stack.pop(); break
      case 'add': stack.push(stack.pop()! + stack.pop()!); break
      case 'mul': stack.push(stack.pop()! * stack.pop()!); break
    }
  }
  return stack[0]
}

const peephole: Experiment = {
  id: 'peephole-bytecode',
  title: 'Peephole bytecode rewriting',
  question: 'Which neighboring instructions can an optimizer erase while preserving the result of an integer stack program?',
  controls: [control('increment', 'Addition operand', 0, 3, 0), control('factor', 'Multiplication operand', 1, 4, 1)],
  run({ increment, factor }) {
    const original: StackOp[] = [{ op: 'input' }, { op: 'push', value: increment }, { op: 'add' }, { op: 'dup' }, { op: 'drop' }, { op: 'push', value: factor }, { op: 'mul' }]
    const rewritten: StackOp[] = []
    const steps: Trace = []
    for (let pc = 0; pc < original.length;) {
      const first = original[pc]
      const next = original[pc + 1]
      const rule = first.op === 'dup' && next?.op === 'drop' ? 'Remove redundant stack copy'
        : first.op === 'push' && first.value === 0 && next?.op === 'add' ? 'Remove additive identity'
        : first.op === 'push' && first.value === 1 && next?.op === 'mul' ? 'Remove multiplicative identity' : undefined
      if (rule) {
        steps.push({ at: pc, action: rule, detail: `Erase instructions ${pc} and ${pc + 1}. The stack has the same integer value afterward.` })
        pc += 2
      } else {
        rewritten.push(first)
        steps.push({ at: pc, action: 'Keep ' + first.op, detail: 'No removable instruction pair starts here.' })
        pc++
      }
    }
    return report({ 'Original instructions': original.length, 'Rewritten instructions': rewritten.length, 'Original output (input 7)': evaluateStack(original, 7), 'Rewritten output': evaluateStack(rewritten, 7) }, steps, 'The optimizer looks only at adjacent instructions. The identity rules assume exact integer operations without overflow for this small workload.')
  },
}

const inlining: Experiment = {
  id: 'profiled-inlining-budget',
  title: 'Profile-guided inlining budget',
  question: 'How many runtime calls can a hotness-first inliner eliminate within a fixed code-growth budget?',
  controls: [control('budget', 'Extra instruction budget', 0, 12, 5), control('renders', 'Render calls per workload', 1, 20, 8)],
  run({ budget, renders }) {
    const sites = [
      { name: 'format', body: 3, calls: 12 }, { name: 'render', body: 6, calls: renders },
      { name: 'validate', body: 4, calls: 5 }, { name: 'trace', body: 2, calls: 2 },
    ].sort((a, b) => b.calls - a.calls)
    let remaining = budget
    let removed = 0
    const selected: string[] = []
    const steps: Trace = []
    for (const site of sites) {
      const cost = site.body - 1
      const fits = cost <= remaining
      if (fits) {
        remaining -= cost
        removed += site.calls
        selected.push(site.name)
      }
      steps.push({ at: steps.length + 1, action: `${fits ? 'Inline' : 'Keep call to'} ${site.name}`, detail: `${site.calls} calls in profile. Replacing the call costs ${cost} extra instructions. Remaining budget ${remaining}.` })
    }
    return report({ 'Inlined sites': selected.join(', ') || 'None', 'Code growth (instructions)': budget - remaining, 'Dynamic calls removed': removed }, steps, 'The pass visits sites in descending call frequency and keeps searching when an expansion is too large. Each inline body replaces one call instruction. It makes a greedy choice without searching every combination.')
  },
}

const hoisting: Experiment = {
  id: 'loop-invariant-hoisting',
  title: 'Loop-invariant code motion',
  question: 'Which integer expressions can move into the loop preheader when the scale factor may change during iteration?',
  controls: [control('iterations', 'Loop iterations', 1, 10, 5), control('changing', 'Vary scale with index (0 off, 1 on)', 0, 1, 0)],
  run({ iterations, changing }) {
    const statements = [
      { name: 'base', args: ['scale', 'two'], op: '*' },
      { name: 'bias', args: ['base', 'one'], op: '+' },
      { name: 'term', args: ['bias', 'i'], op: '*' },
    ]
    const constants = new Map([['one', 1], ['two', 2]])
    if (!changing) constants.set('scale', 3)
    const hoisted = new Map<string, number>()
    const steps: Trace = []
    const apply = (op: string, a: number, b: number) => op === '*' ? a * b : a + b
    for (const { name, args, op } of statements) {
      const [a, b] = args.map(arg => constants.get(arg))
      const invariant = a !== undefined && b !== undefined
      if (invariant) {
        const value = apply(op, a, b)
        constants.set(name, value)
        hoisted.set(name, value)
      }
      steps.push({ at: steps.length + 1, action: `${invariant ? 'Hoist' : 'Retain'} ${name}`, detail: `${name} = ${args.join(' ' + op + ' ')}. ${invariant ? 'Both operands are invariant.' : 'At least one operand varies across iterations.'}` })
    }
    let sum = 0
    let operations = hoisted.size
    for (let i = 0; i < iterations; i++) {
      const env = new Map(constants)
      env.set('i', i)
      env.set('scale', changing ? 3 + i : 3)
      for (const { name, args, op } of statements) {
        if (hoisted.has(name)) continue
        env.set(name, apply(op, env.get(args[0])!, env.get(args[1])!))
        operations++
      }
      sum += env.get('term')!
      steps.push({ at: steps.length + 1, action: `Execute iteration ${i}`, detail: `Scale ${env.get('scale')}, term ${env.get('term')}, running sum ${sum}.` })
    }
    return report({ 'Hoisted expressions': hoisted.size, 'Expression evaluations saved': statements.length * iterations - operations, 'Loop sum': sum }, steps, 'A pure expression becomes invariant once every operand is invariant, including earlier hoisted results. The count covers the three candidate expressions in a loop that always executes.')
  },
}

type Bytecode = { op: 'push' | 'jump-zero'; operand: number } | { op: 'dup' | 'greater-equal' | 'subtract' | 'return' }

const interpreter: Experiment = {
  id: 'branching-stack-vm',
  title: 'Branching bytecode interpreter',
  question: 'Which instructions execute when a stack machine applies a three-credit discount only to qualifying purchases?',
  controls: [control('subtotal', 'Purchase credits', 5, 20, 12), control('threshold', 'Discount threshold', 5, 20, 10)],
  run({ subtotal, threshold }) {
    const code: Bytecode[] = [
      { op: 'push', operand: subtotal }, { op: 'dup' }, { op: 'push', operand: threshold }, { op: 'greater-equal' },
      { op: 'jump-zero', operand: 7 }, { op: 'push', operand: 3 }, { op: 'subtract' }, { op: 'return' },
    ]
    const stack: number[] = []
    const steps: Trace = []
    let pc = 0
    let peak = 0
    let price = 0
    while (pc < code.length) {
      const before = pc
      const instruction = code[pc++]
      switch (instruction.op) {
        case 'push': stack.push(instruction.operand); break
        case 'dup': stack.push(stack[stack.length - 1]); break
        case 'greater-equal': {
          const right = stack.pop()!
          stack.push(Number(stack.pop()! >= right))
          break
        }
        case 'jump-zero': if (stack.pop() === 0) pc = instruction.operand; break
        case 'subtract': {
          const discount = stack.pop()!
          stack.push(stack.pop()! - discount)
          break
        }
        case 'return': price = stack.pop()!; pc = code.length; break
      }
      peak = Math.max(peak, stack.length)
      steps.push({ at: before, action: instruction.op + ('operand' in instruction ? ' ' + instruction.operand : ''), detail: `Stack after dispatch [${stack.join(', ')}]. ${pc === code.length ? 'Return ' + price + ' credits.' : 'Next program counter ' + pc + '.'}` })
    }
    return report({ 'Returned credits': price, Dispatches: steps.length, 'Peak stack depth': peak }, steps, 'Comparison consumes two operands and pushes a Boolean encoded as 0 or 1. Conditional jump pops that flag. A duplicate of the original subtotal stays on the stack for the result.')
  },
}

const inlineCache: Experiment = {
  id: 'polymorphic-inline-cache',
  title: 'Polymorphic property access',
  question: 'At a single property-read site, how many distinct receiver shapes can a bounded inline cache handle?',
  controls: [control('shapes', 'Distinct receiver shapes', 1, 4, 3), control('slots', 'Cache entries', 1, 4, 2)],
  run({ shapes, slots }) {
    const layouts = [['x'], ['z', 'x'], ['a', 'b', 'x'], ['x', 'q', 'r']]
    const cache = new Map<number, number>()
    let generic = false
    let hits = 0
    let slow = 0
    let sum = 0
    const steps: Trace = []
    for (let read = 0; read < shapes * 3; read++) {
      const shape = read % shapes
      const layout = layouts[shape]
      const fields = layout.map((_, pos) => 10 * (shape + 1) + pos)
      let offset = cache.get(shape)
      let action: string
      if (!generic && offset !== undefined) {
        hits++
        action = 'Use cached offset'
      } else {
        slow++
        offset = layout.indexOf('x')
        if (generic) action = 'Generic lookup'
        else if (cache.size < slots) {
          cache.set(shape, offset)
          action = 'Install shape guard'
        } else {
          generic = true
          cache.clear()
          action = 'Switch to generic lookup'
        }
      }
      sum += fields[offset]
      steps.push({ at: read + 1, action, detail: `Shape ${shape + 1} has fields [${layout.join(', ')}]. Read x at offset ${offset}, yielding ${fields[offset]}.` })
    }
    return report({ 'Fast-path hits': hits, 'Layout searches': slow, 'Final state': generic ? 'Megamorphic' : cache.size === 1 ? 'Monomorphic' : 'Polymorphic', 'Sum of reads': sum }, steps, 'Each distinct shape has a fixed property layout. The first miss beyond the cache budget permanently switches this site to generic lookup in this model. The computed values stay the same.')
  },
}

const blockLayout: Experiment = {
  id: 'profile-guided-block-layout',
  title: 'Profile-guided block layout',
  question: 'What happens to taken jumps when a compiler arranges a two-way branch using a profile from a different workload?',
  controls: [control('training', 'Positive inputs in training sample of 10', 0, 10, 7), control('live', 'Positive inputs in live batch of 10', 0, 10, 3)],
  run({ training, live }) {
    const inputs = (positive: number) => Array.from({ length: 10 }, (_, i) => i < positive ? i + 1 : -(i + 1))
    const profile = { positive: 0, negative: 0 }
    for (const value of inputs(training)) profile[value > 0 ? 'positive' : 'negative']++
    const fallthrough = profile.positive > profile.negative ? 'positive' : 'negative'
    const steps: Trace = [
      { at: 0, action: 'Lay out return blocks', detail: `Training counts: ${profile.positive} positive, ${profile.negative} negative. Place the ${fallthrough} return block immediately after the branch.` },
    ]
    let jumps = 0
    let originalJumps = 0
    for (const value of inputs(live)) {
      const path = value > 0 ? 'positive' : 'negative'
      const taken = path !== fallthrough
      if (taken) jumps++
      if (path !== 'negative') originalJumps++
      steps.push({ at: steps.length, action: taken ? 'Take jump' : 'Fall through', detail: `Input ${value} selects the ${path} return block.` })
    }
    return report({ 'Fall-through block': fallthrough, 'Baseline taken jumps': originalJumps, 'Profile-guided taken jumps': jumps }, steps, 'Both successor blocks return directly. Layout chooses the more frequent recorded successor for fall-through, retaining the original negative fall-through on a tie. The count measures taken jumps, independent of CPU prediction.')
  },
}

export const compilers: Experiment[] = [
  lexer, parser, bindings, propagation, elimination, registers, ssa, peephole,
  inlining, hoisting, interpreter, inlineCache, blockLayout,
]
