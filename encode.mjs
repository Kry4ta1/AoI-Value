// Static geometry for the four-seat value model. Dots denote water.
// Current terrain, ownership and player resources come from the snapshot.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const rows = [
  '#.#####.####.',
  '#..####.###.#',
  '###.###..#..#',
  '###.##.#..###',
  '####...######',
  '#...##.##.###',
  '#.##.##......',
  '..##.########.',
  '###.#########',
]
const wheel = 'DPSLFMW'
const force = { w: 1, g: 2, s: 2, p: 3, u: 3, t: 2, m: 4 }
const events = ['w', 'g', 's', 'big', 'dig', 'sci', 'city', 'tech', 'inno', 'edge']
// Event, points, discipline and its round-end reward threshold.
const tiles = [
  ['w', 2, 1, 3],
  ['w', 2, 0, 3],
  ['g', 3, 1, 3],
  ['g', 3, 3, 4],
  ['s', 4, 0, 1],
  ['big', 5, 3, 2],
  ['big', 5, 0, 2],
  ['dig', 2, 2, 1],
  ['sci', 1, 3, 3],
  ['city', 5, 2, 4],
  ['tech', 3, 2, 3],
  ['inno', 5, 1, 2],
]
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const sequence = [1, 2, 3, 4, 5, 6]
const cells = {},
  land = []
for (const [r, row] of rows.entries()) {
  let n = 0
  for (const [index, t] of [...row].entries()) {
    const c = index - Number(r === 7)
    const id = t === '.' ? '~' + r + '-' + c : 'ABCDEFGHI'[r] + ++n
    cells[id] = { id, r, x: c + (r % 2) * 0.5 }
    if (t !== '.') land.push(id)
  }
}
function distance(a, b) {
  const A = cells[a],
    B = cells[b],
    dy = Math.abs(A.r - B.r)
  return Math.max(dy, Math.abs(A.x - B.x) + dy / 2)
}
for (const cell of Object.values(cells)) {
  const { id } = cell
  cell.near = Object.keys(cells).filter((k) => distance(id, k) === 1)
  cell.coast = cell.near.some((k) => k[0] === '~')
  cell.border = cell.near.length < 6
}
const sails = {}
for (const a of land) {
  const depths = (sails[a] = {})
  let frontier = [a],
    seen = new Set()
  for (let n = 0; n <= 4; n++) {
    const next = []
    for (const f of frontier)
      for (const k of cells[f].near) {
        if (k[0] !== '~') {
          if (k !== a) depths[k] ??= n
        } else if (!seen.has(k)) {
          seen.add(k)
          next.push(k)
        }
      }
    frontier = next
  }
}

function cost(t, home) {
  const d = Math.abs(wheel.indexOf(t) - wheel.indexOf(home))
  return Math.min(d, 7 - d)
}
const costs = Object.fromEntries(
  [...wheel].map((t) => [t, Object.fromEntries([...wheel].map((h) => [h, cost(t, h)]))]),
)

// Ownership, connected groups and hypothetical end-of-game rankings.
const has = (p, k) => p.skills.includes(k)
const owns = (p, k) => p.inv.includes(k)
const available = (s, p) => 7 - s.deployed[p.i] - p.sch
const adjacent = (s, a, b) =>
  cells[a].near.includes(b) || s.bridges.some((r) => (r.a === a && r.b === b) || (r.b === a && r.a === b))
const buildings = (s, p) => Object.keys(s.b).filter((k) => s.b[k].i === p.i)
const count = (s, p, t, supply = false) =>
  buildings(s, p).filter((k) => s.b[k].t === t && (!supply || !s.b[k].neutral)).length

const strength = (b) => force[b.t] + (b.annex ? 1 : 0)
function reach(s, p, a, b) {
  return adjacent(s, a, b) || sails[a][b] <= p.sail
}
function groups(s, p, final = false) {
  const left = new Set(buildings(s, p)),
    out = []
  while (left.size) {
    const group = [left.values().next().value]
    left.delete(group[0])
    for (const a of group)
      for (const b of left) {
        if (
          final
            ? reach(s, p, a, b) ||
              (p.f === 7 && distance(a, b) === 2) ||
              (p.palace === 9 && distance(a, b) <= 3)
            : adjacent(s, a, b)
        ) {
          group.push(b)
          left.delete(b)
        }
      }
    out.push(group)
  }
  return out
}
function ranked(list, prizes) {
  return list.map((x) => {
    if (!x) return 0
    const first = list.filter((v) => v > x).length,
      n = list.filter((v) => v === x).length
    return Math.floor(sum(prizes.slice(first, first + n)) / n)
  })
}
function standing(s, i) {
  const sizes = s.ps.map((p) => Math.max(0, ...groups(s, p, true).map((g) => g.length)))
  const area = ranked(sizes, [18, 12, 6])[i]
  const science = sum(
    [0, 1, 2, 3].map(
      (d) =>
        ranked(
          s.ps.map((p) => p.science[d]),
          [8, 4, 2],
        )[i],
    ),
  )
  return { area, size: sizes[i], science }
}
function income(s, p) {
  const w = count(s, p, 'w', true),
    g = count(s, p, 'g', true),
    b = p.bonus,
    h = p.palace
  const tools =
    1 +
    w -
    (w >= 5 ? 1 : 0) +
    [3, 6].includes(b) * (b === 6 ? 2 : 1) +
    [8, 11].includes(h) +
    has(p, 0) +
    3 * owns(p, 12)
  const coins =
    2 * g +
    (p.home === 'M' ? 2 + (g > 0) : 0) +
    (p.f === 9 ? 2 : 0) +
    ([0, 0, 0, 0, 0, 0, 0, 4, 2, 6][b] || 0) +
    (h === 8 ? 2 : h === 10 ? 6 : 0) +
    2 * has(p, 1) +
    2 * has(p, 10) +
    5 * owns(p, 13)
  const magic =
    [0, 1, 2, 4, 6][g] +
    (p.f === 9 ? 2 : 0) +
    (b === 2 ? 3 : b === 8 ? 4 : 0) +
    [0, 5, 0, 2, 2, 4, 2, 4, 2, 0, 0, 0, 8, 0, 6, 6, 2, 2][h] +
    has(p, 2) +
    2 * has(p, 10) +
    4 * owns(p, 16)
  const sch = count(s, p, 's', true) + count(s, p, 'u', true) + (b === 1) + (h === 9)
  const book = Number(b === 4 || b === 5) + [6, 16].includes(h) + has(p, 2)
  return { tools, coins, magic, sch, book, points: 3 * has(p, 1) + 2 * owns(p, 15) }
}
function scienceIncome(p) {
  const [bank, law, engineering, medicine] = p.science
  return {
    coins: bank >= 9 ? 3 : 0,
    magic: law >= 9 ? 6 : 0,
    tools: engineering >= 9 ? 1 : 0,
    points: medicine >= 9 ? 3 : 0,
  }
}

// 0..190: resources, structures, income, towns and tile identities.
function position(s, i) {
  const p = s.ps[i],
    r = s.round,
    own = buildings(s, p),
    blocs = groups(s, p)
  const base = income(s, p),
    extra = scienceIncome(p),
    levels = p.science
  const me = standing(s, i),
    w = p.skills.includes(7),
    future = 6 - r
  const x = [
    r / 6,
    p.tools / 6,
    p.coins / 12,
    p.sch / 3,
    ...p.magic.map((z) => z / 6),
    sum(p.magic) / 8,
    ...p.books.map((z) => z / 3),
    sum(p.books) / 5,
    p.keys / 3,
    p.sail / 3,
    p.terraform / 2,
    p.annex / 2,
    s.deployed[i] / 5,
    p.cities.length / 3,
    p.skills.length / 5,
    p.inv.length / 3,
    Number(!!p.palace),
    ...levels.map((z) => z / 10),
    Math.min(...levels) / 7,
    Math.max(...levels) / 10,
    sum(levels) / 32,
    levels.filter((z) => z >= 9).length / 3,
    me.area / 18,
    me.size / 12,
    me.science / 20,
    own.length / 12,
    blocs.length / 5,
    s.order.indexOf(i) / 3,
    s.bridges.filter((b) => b.i === i).length / 3,
  ]
  for (const k of ['w', 'g', 's', 'p', 'u', 'm', 't'])
    x.push(own.filter((z) => s.b[z].t === k).length / (k === 'w' ? 5 : k === 's' || k === 'g' ? 3 : 1))
  for (const k of ['tools', 'coins', 'sch', 'magic', 'book', 'points'])
    x.push((((base[k] || 0) + (extra[k] || 0)) * future) / 20)
  x.push(
    ((base.sch * p.skills.includes(7) + p.cities.length * p.skills.includes(8)) * future) / 10,
    (Math.min(...levels) * p.skills.includes(11) * future) / 20,
    p.skills.includes(8) * p.cities.length * 0.4,
    (Math.min(...levels) * p.skills.includes(11)) / 6,
    (p.sch * w) / 3,
    p.bonus === 1 ? p.sch / 2 : 0,
  )
  // 56..66: progress toward towns and reachable terrain.
  const progress = []
  for (const g of blocs) {
    if (g.some((z) => s.b[z].city)) continue
    const power = sum(g.map((z) => strength(s.b[z])))
    const size = g.length + g.filter((z) => s.b[z].annex).length
    const need = g.some((z) => s.b[z].t === 'm') ? 2 : g.some((z) => s.b[z].t === 'u') ? 3 : 4
    const gap = Math.max(0, need - size) + Math.max(0, (p.palace === 8 ? 6 : 7) - power)
    const room = new Set(
      g.flatMap((z) =>
        cells[z].near.filter(
          (j) => s.terrain[j] && !s.b[j] && !cells[j].near.some((b) => s.b[b]?.i === i && s.b[b].city),
        ),
      ),
    )
    progress.push((11 - gap + Math.min(room.size, 3)) / 12)
  }
  x.push(
    ...progress
      .sort((a, b) => b - a)
      .concat([0, 0, 0])
      .slice(0, 3),
  )
  const near = [0, 0, 0, 0],
    ways = [0, 0, 0, 0]
  for (const z in s.terrain)
    if (!s.b[z]) {
      const d = costs[s.terrain[z]][p.home]
      if (own.some((j) => adjacent(s, j, z))) near[d]++
      if (
        own.some(
          (j) =>
            sails[j][z] <= p.sail + Number(p.bonus === 0) ||
            (p.f === 7 && distance(j, z) === 2) ||
            (p.palace === 9 && distance(j, z) <= 3),
        )
      )
        ways[d]++
    }
  for (const v of [...near, ...ways]) x.push(Math.min(v, 12) / 8)
  // 67..190: categorical indicators and available inventions.
  for (const [n, id] of [
    [6, r - 1],
    [12, p.f],
    [7, wheel.indexOf(p.home)],
    [17, p.palace || p.plan],
    [10, p.bonus],
    [12, s.rounds[r - 1]],
    [12, s.rounds[r]],
  ]) {
    for (let j = 0; j < n; j++) x.push(Number(j === id))
  }
  for (let id = 0; id < 12; id++) x.push(Number(p.skills.includes(id)))
  for (let id = 0; id < 18; id++) x.push(Number(p.inv.includes(id)))
  for (let id = 0; id < 18; id++) x.push(Number(s.shelf.some((o) => o.id === id)))
  return x
}

// 191..287: passing, available bonuses and expansion options.
function opportunities(s, i) {
  const p = s.ps[i],
    r = s.round,
    left = 6 - r
  const x = position(s, i),
    own = buildings(s, p)
  const w = own.filter((z) => s.b[z].t === 'w' && !s.b[z].neutral)
  const count = (t) => own.filter((z) => s.b[z].t === t).length
  const sk = (id) => p.skills.includes(id),
    has = (id) => p.inv.includes(id)
  const bonus = p.bonus,
    h = p.palace
  const books = sum(p.books),
    [a, b, c] = p.magic
  const coins = c + Math.floor(b / 2)
  const pass =
    (bonus === 3 ? 4 * (count('p') + count('u')) : 0) +
    (h === 7 ? 3 * count('s') : 0) +
    (has(1) ? 2 * count('g') : 0) +
    2 * p.cities.length * sk(8) +
    (sk(11) ? Math.min(...p.science) : 0)
  x.push(
    pass / 12,
    (pass * left) / 70,
    Number(!h),
    (Number(!!h) * left) / 5,
    (Number(!!h) * (6 - r) * Number([1, 2, 4, 9, 13].includes(h))) / 5,
    p.keys > 0 ? 1 : 0,
    available(s, p) / 6,
    coins / 6,
    ((a + b + c) * left) / 48,
    Math.min(p.tools, (p.coins + coins) / 2) / 5,
    Math.min(books, 5) / 5,
    +(books >= 5 + p.inv.length),
    s.shelf.filter((o) => o.disc.every((d) => p.books[d] >= 2)).length / 4,
    (p.sch * (2 * sk(7) + 2 * (bonus === 1))) / 8,
    (p.terraform * left) / 8,
    +!p.sail,
    (Number(p.sail > 0) * left) / 5,
    (left * Math.min(4, w.length)) / 20,
    (p.cities.length * left) / 8,
    (sk(9) * left) / 5,
    h === 7 ? (count('s') * left) / 12 : 0,
    s.passed.length / 3,
    s.used.length / 8,
    s.pool.reduce((q, y) => Math.max(q, y.coins), 0) / 4,
  )
  for (const key of ['p', 'b', 'k', 'f', 'i0', 'i2']) x.push(+p.used.includes(key))
  for (const k of events) {
    const [type, v] = tiles[s.rounds[r - 1]]
    x.push(((type === k ? v : 0) + (r === 6 && s.extra[0] === k ? s.extra[1] : 0)) / 5)
  }
  // 231..270: science competition and forthcoming rewards.
  for (const d of [0, 1, 2, 3]) {
    const level = p.science[d]
    x.push(
      level >= 9 ? 1 : 0,
      +(level === 7 && !p.keys),
      +(level === 12),
      (Number(level >= 9) * left) / 5,
      p.books[d] / 3,
      Number(p.books[d] >= 2),
      +(level > 0 && level === Math.max(...s.ps.map((t) => t.science[d]))),
    )
  }
  for (let q = 0; q < 12; q++) {
    const [, , d, threshold] = tiles[q]
    const z = s.rounds.indexOf(q)
    x.push(
      z >= r - 1 && z < 5
        ? Math.floor((p.science[d] + 3 * (p.f === 2)) / threshold) / (z === r - 1 ? 4 : 8)
        : 0,
    )
  }
  // 271..287: expansion, town deficits and workshop adjacency.
  const open = [0, 0, 0, 0],
    edges = [0, 0, 0, 0]
  let blocked = 0
  const flexible = own.filter((z) => !s.b[z].city)
  for (const z of land) {
    if (s.b[z]) continue
    const far = own.some(
      (k) =>
        sails[k][z] <= p.sail + Number(bonus === 0) ||
        (p.f === 7 && distance(k, z) === 2) ||
        (h === 9 && distance(k, z) <= 3),
    )
    if (!far) continue
    const cost = costs[s.terrain[z]][p.home]
    const near = cells[z].near
    if (cells[z].border) edges[cost]++
    if (near.some((k) => s.b[k]?.i === i && s.b[k].city)) blocked += +(cost <= 1)
    else if (near.some((k) => s.b[k]?.i === i)) open[cost]++
  }
  const deficits = [0, 0, 0, 0]
  for (const g of groups(s, p)) {
    if (s.b[g[0]].city) continue
    const need = g.some((z) => s.b[z].t === 'm') ? 2 : g.some((z) => s.b[z].t === 'u') ? 3 : 4
    const gap =
      Math.max(0, need - g.length - g.filter((k) => s.b[k].annex).length) +
      Math.max(0, (h === 8 ? 6 : 7) - sum(g.map((z) => strength(s.b[z]))))
    deficits[Math.min(3, Math.max(0, gap - 1))]++
  }
  const cheap = w.filter((z) => cells[z].near.some((k) => s.b[k] && s.b[k].i !== i))
  x.push(
    ...open.map((n) => Math.min(n, 8) / 4),
    ...edges.map((n) => Math.min(n, 8) / 4),
    ...deficits,
    blocked / 6,
    cheap.length / 4,
    flexible.length / 6,
    cheap.filter((k) => !s.b[k].city).length / 3,
    (sk(9) * (edges[0] + edges[1])) / 5,
  )
  return x
}

// 288..391: action combinations and forward-looking features.
function vector(s, i) {
  const p = s.ps[i],
    x = opportunities(s, i),
    own = buildings(s, p),
    r = s.round,
    left = 6 - r
  const b = p.bonus,
    h = p.palace,
    f = p.f,
    sk = (k) => p.skills.includes(k),
    inv = (k) => p.inv.includes(k)
  const c = (k) => own.filter((z) => s.b[z].t === k && !s.b[z].neutral).length
  const w = c('w'),
    g = c('g'),
    sc = c('s'),
    u = c('u'),
    books = sum(p.books),
    cities = p.cities.length
  const future = income(s, p),
    sci = scienceIncome(p)
  const [low, mid, power] = p.magic,
    liquid = power + Math.floor(mid / 2)
  const coins = p.coins + 0.65 * liquid,
    tools = p.tools + p.sch * 0.6
  const spare = (k) => +!p.used.includes(k)
  const free = [
    +(b === 4) * spare('b'),
    +(b === 6) * spare('b'),
    +(f === 10 || f === 11) * spare('f'),
    +sk(6) * spare('k'),
    +inv(0) * spare('i0'),
    +inv(2) * spare('i2'),
  ]
  const usable = spare('p'),
    pal = [1, 2, 3, 4, 6, 13].map((n) => +(h === n) * usable)
  const sch = p.sch * (2 * sk(7) + 2 * (b === 1))
  const mobile = h === 9 || f === 7
  const need = p.inv.length === 3 ? 0 : 5 + (p.home === 'W' && p.inv.length === 1 ? 0 : p.inv.length)
  const affordable = s.shelf.filter((a) => a.disc.every((d) => p.books[d] >= 2))
  const canBuy = +(!!need && books >= need && !!affordable.length)
  const extraCash = h || own.some((z) => s.b[z].t === 'p') ? 0 : 5
  const nextScience = p.science.map((z) => Math.min(1, Math.max(0, z - 5) / 4))
  x.push(
    ...free,
    ...pal,
    sch / 12,
    +(liquid >= 4),
    +(liquid >= 6),
    +(low + mid === 0),
    coins / 12,
    tools / 6,
    canBuy,
    canBuy * +(coins >= extraCash),
    Math.max(0, need - books) / 6,
    Math.min(1, books / Math.max(1, need)),
    p.annex / 2,
    Math.min(...p.science) / 8,
    (future.tools + sci.tools) / 8,
    (future.coins + sci.coins) / 12,
    (future.magic + sci.magic) / 10,
    ...nextScience,
  )
  // 319..337: effective reach and estimated cost of completing towns.
  const range = p.sail + (b === 0),
    rate = 3 - p.terraform
  let usableLand = 0,
    coast = 0,
    border = 0,
    alone = 0,
    hop = 0,
    sites = 0,
    near = 0
  const cost = {}
  for (const z of land) {
    if (s.b[z]) continue
    const route =
      mobile && own.some((k) => (f === 7 && distance(k, z) === 2) || (h === 9 && distance(k, z) <= 3))
    if (!route && !own.some((k) => sails[k][z] <= range || cells[k].near.includes(z))) continue
    const d = costs[s.terrain[z]][p.home]
    cost[z] = d * rate + 1
    const factor = 1 / cost[z]
    usableLand += factor
    if (cells[z].coast) coast += factor
    if (cells[z].border) border += factor
    const a = cells[z].near.filter((q) => s.b[q]?.i === i)
    if (!a.length) {
      alone += factor
      if (route) hop += factor
    } else if (a.every((q) => !s.b[q].city)) sites += factor
    if (cells[z].near.some((q) => s.b[q] && s.b[q].i !== i)) near += factor
  }
  const towns = []
  for (const group of groups(s, p)) {
    if (group.some((z) => s.b[z].city)) continue
    const want = group.some((z) => s.b[z].t === 'm') ? 2 : group.some((z) => s.b[z].t === 'u') ? 3 : 4
    const size = group.length + group.filter((z) => s.b[z].annex).length
    const adjacent = [
      ...new Set(
        group.flatMap((z) =>
          cells[z].near.filter((q) => cost[q] && !cells[q].near.some((a) => s.b[a]?.i === i && s.b[a].city)),
        ),
      ),
    ]
    const available = adjacent.map((q) => cost[q]).sort((a, b) => a - b)
    const places = Math.max(0, want - size - p.annex)
    const power = Math.max(0, (h === 8 ? 6 : 7) - sum(group.map((z) => strength(s.b[z]))) - places - p.annex)
    const required = sum(available.slice(0, places)) + 2 * power + Math.max(0, places - available.length) * 5
    towns.push(1 / (1 + required / 4))
  }
  towns.sort((a, b) => b - a)
  const live = Math.min(usableLand, 9 - w, tools, coins / 2),
    bonus = sk(9) ? Math.min(border, live) : 0
  const jumps = mobile ? Math.min(hop, tools + (h === 9 ? p.sch : 0)) : 0
  const closeness = towns.slice(0, 3).reduce((a, v) => a + v * v, 0)
  x.push(
    ...[...towns, 0, 0, 0].slice(0, 3),
    closeness,
    ...[usableLand, coast, border, alone, hop, sites, near, live, bonus, jumps].map(
      (z) => Math.min(10, z) / 5,
    ),
    (Math.min(coast, live) * ((b === 0) + (f === 8))) / 5,
    (Math.min(sc, 3) * +(h === 7)) / 3,
    (Math.min(4, w) * +(b === 2 || h === 13)) / 4,
    ((left + 1) * (sk(7) * future.sch + sk(8) * cities)) / 10,
    (p.terraform * (left + 1)) / 8,
  )
  // 338..391: scoring horizons, science gaps and shared actions.
  const prize = events.map((k) =>
    sequence.map((n) => {
      const [ev, v] = tiles[s.rounds[n - 1]]
      return (ev === k ? v : 0) + (n === 6 && s.extra[0] === k ? s.extra[1] : 0)
    }),
  )
  const chances = [
    live,
    Math.min(w, tools / 2, coins / 3),
    Math.min(g + w * 0.5, tools / 3, coins / 5),
    +((g && !h) || (sc && !u)),
    tools / rate,
    p.sch + 1,
    closeness,
    Math.min(p.sch, 5 - p.terraform - p.sail),
    canBuy,
    Math.min(live, border),
  ]
  for (let j = 0; j < events.length; j++) {
    const seq = prize[j]
    x.push((seq[r - 1] * chances[j]) / 10, (seq[r] || 0) / 5, sum(seq.slice(r)) / 8)
  }
  for (let d = 0; d < 4; d++) {
    const level = p.science[d]
    const best = Math.max(...s.ps.filter((q) => q.i !== i).map((q) => q.science[d]))
    x.push((level - best) / 10, +(level >= 7 && !p.keys && level < 8), (+(level >= 9) * left) / 5)
  }
  const on = (key) => +!s.used.includes(key)
  for (let n = 0; n < 6; n++) x.push(on('p' + n), on('b' + n) * s.bookActions.includes(n))
  return x
}

// Convert an engine snapshot to a single seat's model input.
export function encode(state, seat = 0) {
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw new RangeError('Seat must be 0, 1, 2 or 3')
  if (
    state?.ps?.length !== 4 ||
    state.ps.some((p, i) => p.i !== i) ||
    state.phase !== 'action' ||
    !Number.isInteger(state.round) ||
    state.round < 1 ||
    state.round > 6
  )
    throw new Error('Expected a four-seat action-phase snapshot, rounds 1 through 6')
  if (!state.terrain || land.some((k) => !Object.hasOwn(costs, state.terrain[k])))
    throw new Error('Expected the complete terrain map')
  const vp = state.ps[seat].vp
  const features = vector(state, seat)
  if (features.length !== 392 || !Number.isFinite(vp) || !features.every(Number.isFinite))
    throw new Error('Incomplete state or invalid feature vector')
  return { round: state.round, vp, features }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = process.argv[2] ?? new URL('./board.json', import.meta.url)
  const state = JSON.parse(readFileSync(file, 'utf8'))
  console.log(JSON.stringify(encode(state, Number(process.argv[3] ?? 0))))
}
