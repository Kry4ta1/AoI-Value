<h1 align="center">AoI Value</h1>

<p align="center">
  Predict final scores in four-player games of <em>Age&nbsp;of&nbsp;Innovation</em>.
</p>

<p align="center">
  <a href="https://openboardgame.cn/#innovation"><strong>Play online · 在线试玩</strong></a>
  &nbsp; · &nbsp; <a href="https://openboardgame.cn/">OpenBoardGame</a>
  &emsp; <a href="#quick-start">Quick&nbsp;start</a>
  &nbsp; · &nbsp; <a href="#community">QQ 交流群&nbsp;1083340267</a>
</p>

[![Round 5 of a four-player Age of Innovation game on OpenBoardGame. The Inventors have 104 points.](assets/round-5.jpg)](https://openboardgame.cn/#innovation)

<p align="center">
  <sub>Round 5 · Inventors · 104 VP &emsp; Forecast&nbsp;<strong>206.7</strong> &nbsp;·&nbsp; Final&nbsp;<strong>204</strong></sub>
</p>

## Quick start

Run the model locally with **Node.js 22+**. Inference uses the CPU and requires no npm packages.

```sh
node predict.mjs board.json 0
```

This command uses a separate round 3 example. Seat 0 has 29 points and a predicted final score of **163.0531**, including the points already earned. Change the seat index to `1`, `2` or `3` to evaluate another player.

<details>
<summary>Reproduce the prediction in the screenshot</summary>

The image shows a self-play position in the OpenBoardGame client. The Inventors' position is step 40 of the fifth seat trajectory in [sample.jsonl](sample.jsonl). The model sees only the board features at that step. The recorded final score is shown for comparison.

```js
import { readFileSync } from 'node:fs'
import { predict } from './predict.mjs'

const lines = readFileSync('sample.jsonl', 'utf8').trim().split('\n')
const { steps, score } = JSON.parse(lines[4])
const position = steps[39]
console.log(position.vp, predict(position).toFixed(1), score) // 104 206.7 204
```

This single snapshot illustrates the output. Use independent games to measure forecast accuracy.

</details>

<details>
<summary>Evaluate all four seats in Node.js</summary>

```js
import { readFileSync } from 'node:fs'
import { encode } from './encode.mjs'
import { predict } from './predict.mjs'

const board = JSON.parse(readFileSync('board.json', 'utf8'))
const scores = board.ps.map(({ i }) => predict(encode(board, i)))
console.log(scores)
```

</details>

<details>
<summary>Board format and 392 input features</summary>

Use [board.json](board.json) as the input schema for a four-player reverse-snake game. Supply the decoded game state with `phase` set to `action`, `round` in 1–6 and four players in seat order. Keep the original numeric tile IDs. The encoder reads all 81 land spaces, buildings and bridges, player boards, turn order, scoring tiles, supplies and action availability. It ignores player names and move logs.

To check the encoding separately, run these commands. Both predictions should match. [example.json](example.json) contains the reference input for seat 0.

```sh
node encode.mjs board.json 0 > input.json
node predict.mjs input.json
node predict.mjs example.json
```

[encode.mjs](encode.mjs) defines the order and scaling of the features. Convert external replays into the project's board representation first.

| Feature indices | Information |
| --- | --- |
| 0–55 | Resources, power bowls, science, buildings and income |
| 56–66 | Town progress and reachable terrain |
| 67–190 | Round, faction, home terrain, palace and tile identities |
| 191–270 | Passing, scoring opportunities, science races and rewards |
| 271–287 | Expansion, town deficits and workshop adjacency |
| 288–337 | Special actions, affordability and town completion costs |
| 338–391 | Future scoring, science gaps and public actions |

</details>

## Model

Two networks estimate how many points a player will earn before the game ends. AoI Value averages those estimates and adds the player's current score. The model returns points, with no move recommendation or win probability.

| Network | Architecture | Parameters | TD λ |
| --- | --- | ---: | ---: |
| TD50 | 392 → 192 → 112 → 1 | 97,185 | 0.82 |
| TD52 | 392 → 256 → 112 → 1 | 129,505 | 0.90 |

Both networks use ReLU hidden layers and a linear output. Each predicts remaining points as `20 × output + round offset`. In [weights.json](weights.json), each layer stores its row and column counts and base64-encoded little-endian float32 values. Each row ends with its bias.

## Training

[train.py](train.py) supports fine-tuning and training from scratch. The [sample dataset](sample.jsonl) contains **4 self-play games, 16 seat trajectories and 908 positions** from the development tournament. Its four randomly generated openings are separate from the frozen benchmark.

<details>
<summary>Install dependencies and train a pair of networks</summary>

Tested on Python 3.12.2, NumPy 1.26.4 and PyTorch 2.2.2. These commands fine-tune the bundled weights on the CPU and use the result for inference.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install numpy==1.26.4 torch==2.2.2
python train.py sample.jsonl --epochs 2 --device cpu --out tuned.json
node predict.mjs board.json 0 tuned.json
```

To start from random weights or resume from the saved pair, use the corresponding command.

```sh
python train.py sample.jsonl --init scratch --epochs 2 --out scratch.json
python train.py sample.jsonl --init tuned.json --epochs 2 --out continued.json
```

The trainer refuses to overwrite an existing file. Without `--device`, it uses CUDA when available and otherwise uses the CPU. In JavaScript, import `loadWeights` from `predict.mjs` and pass its return value as the second argument to `predict`.

</details>

<details>
<summary>Prepare your own trajectories</summary>

Write one JSON object per line for each seat in each completed game.

| Field | Content |
| --- | --- |
| `opening` | Stable string identifying the initial setup. Reuse the ID across seats, repeated runs and seat rotations of that setup. |
| `seat` | Seat index 0–3 |
| `score` | Final points after all end-game bonuses for that seat |
| `steps` | Chronological array of `encode(board, seat)` outputs covering all six rounds |

Record each seat at the first turn after income each round. Then record that seat's subsequent decisions, skipping continuations of free conversions. Keep the final score outside the feature vector. Include at least two distinct openings.

A fixed shuffle reserves one tenth of the openings, rounded down with a minimum of one, for validation. The bundled example splits into 687 training positions and 221 validation positions.

</details>

<details>
<summary>Training method and checkpoint history</summary>

The trainer computes TD(λ) targets in final-score units over 18 backup steps. Each trajectory stops at its own terminal score. Training uses AdamW, a cosine learning-rate schedule, dropout and smooth L1 loss. The trainer keeps the epoch with the lowest held-out mean absolute error for each network.

The original run initialized both networks from earlier value models and refined them on simulated games. Human game records informed earlier policies. The run used historical batches, recent-game resampling and multi-stage selection. This trainer uses a single dataset and a simpler validation criterion. The included sample lets you test the workflow. Reproducing the original weights requires additional data and training stages.

</details>

## Community

[Play Age of Innovation](https://openboardgame.cn/#innovation) on [OpenBoardGame](https://openboardgame.cn/). Sign in to play. New accounts require an invitation code.

欢迎加入 **QQ 交流群 `1083340267`**，约一局《大创造时代》，聊聊逆蛇轮选和桌游 AI。首次注册需要邀请码，可以在群里咨询。

## License

You may use, modify and share the project for noncommercial purposes under the [applicable terms](LICENSE).

| Material | License |
| --- | --- |
| Code and code examples | [PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) |
| Model weights, sample data and documentation | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) |

**Commercial use requires separate authorization.** Contact the maintainer through [GitHub Issues](https://github.com/Kry4ta1/AoI-Value/issues) for licensing inquiries.

允许按相应许可进行非商业使用、修改与分享。**商用须另行取得授权。** 游戏截图仅供展示，不在上述许可范围内。

---

<sub>Unofficial community project. The game client, search agent and human replays are excluded. The gameplay screenshot is for illustration only. Third-party rights remain with their respective holders.</sub>
