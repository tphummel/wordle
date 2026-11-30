// POST /add-puzzle
// Called by the iOS Shortcut (static/tools/ios-shortcut.js). Commits the puzzle
// file to a new branch, opens a PR, and labels it `puzzle` so Mergify merges it.
//
// Required env (Cloudflare Pages secrets):
//   GITHUB_TOKEN     - PAT for tphummel (contents + pull requests write). Must be the
//                      repo owner's so Mergify's author=tphummel rule matches.
//   SHORTCUT_SECRET  - shared secret the Shortcut sends as `Authorization: Bearer <secret>`
//
// Body (JSON): { branch, path, message, title, fileText, note }

const REPO = 'tphummel/wordle'
const API = `https://api.github.com/repos/${REPO}`

function gh(env, path, init = {}) {
  return fetch(API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'wordle-shortcut',
      'Content-Type': 'application/json',
    },
  })
}

async function must(res, step) {
  if (!res.ok) throw new Error(`${step} failed: ${res.status} ${await res.text()}`)
  return res.json()
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function buildContent(fileText, note) {
  const trimmed = (note || '').trim()
  return trimmed ? `${fileText.replace(/\n*$/, '\n')}${trimmed}\n` : fileText
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return new Response('POST only', { status: 405 })
  if (!env.SHORTCUT_SECRET || request.headers.get('Authorization') !== `Bearer ${env.SHORTCUT_SECRET}`) {
    return new Response('unauthorized', { status: 401 })
  }

  let body
  try { body = await request.json() } catch { return new Response('invalid json', { status: 400 }) }
  const { branch, path, message, title, fileText, note } = body
  if (!branch || !path || !message || !fileText || !path.startsWith('content/w/')) {
    return new Response('missing or invalid fields', { status: 400 })
  }

  try {
    const main = await must(await gh(env, '/git/ref/heads/main'), 'get main')
    await must(await gh(env, '/git/refs', {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: main.object.sha }),
    }), 'create branch')
    await must(await gh(env, `/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({ message, branch, content: toBase64(buildContent(fileText, note)) }),
    }), 'commit file')
    const pr = await must(await gh(env, '/pulls', {
      method: 'POST',
      body: JSON.stringify({ title: title || message, head: branch, base: 'main' }),
    }), 'open PR')
    await must(await gh(env, `/issues/${pr.number}/labels`, {
      method: 'POST',
      body: JSON.stringify({ labels: ['puzzle'] }),
    }), 'add label')
    return Response.json({ url: pr.html_url, number: pr.number })
  } catch (e) {
    return new Response(String(e.message || e), { status: 502 })
  }
}
