import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { encode } from './encode.mjs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
export function loadWeights(file = new URL('./weights.json', import.meta.url)) {
  const models = read(file)
  if (models.length !== 2) throw new Error('Expected two value networks')
  for (const model of models) {
    model.layers = model.layers.map(([rows, cols, encoded]) => {
      const bytes = Buffer.from(encoded, 'base64')
      const weights = new Float32Array(rows * (cols + 1))
      for (let i = 0; i < weights.length; i++) weights[i] = bytes.readFloatLE(i * 4)
      return { rows, cols, weights }
    })
  }
  return models
}

const defaults = loadWeights()

function forward(model, x) {
  for (const [index, { rows, cols, weights }] of model.layers.entries()) {
    const y = new Float32Array(rows)
    for (let j = 0; j < rows; j++) {
      const start = j * (cols + 1)
      let v = weights[start + cols]
      for (let k = 0; k < cols; k++) v = Math.fround(v + x[k] * weights[start + k])
      y[j] = index === model.layers.length - 1 ? v : Math.max(0, v)
    }
    x = y
  }
  return x[0]
}

export function predict({ round, vp, features }, models = defaults) {
  if (!Number.isInteger(round) || round < 1 || round > 6 || !Number.isFinite(vp))
    throw new Error('Expected a round from 1 to 6 and a numeric vp')
  if (!Array.isArray(features) || features.length !== 392 || !features.every(Number.isFinite))
    throw new Error('Expected 392 numeric features')
  const remaining = models.map((m) => 20 * forward(m, features) + m.offset[round - 1])
  return vp + (remaining[0] + remaining[1]) / 2
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, seat, weights] = process.argv
  const data = read(file ?? new URL('./board.json', import.meta.url))
  if (data.features && seat != null && Number(seat) !== 0)
    throw new Error('An encoded sample already represents a single seat')
  const input = data.features ? data : encode(data, Number(seat ?? 0))
  console.log(predict(input, weights ? loadWeights(weights) : defaults).toFixed(4))
}
