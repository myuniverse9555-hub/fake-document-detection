import express from 'express'
import cors from 'cors'
import crypto from 'node:crypto'
import 'dotenv/config'

const app = express()
const port = Number(process.env.PORT || 8787)
const challenges = new Map()
const registry = new Map()
const auditLog = []
const makeHash = (value) => crypto.createHash('sha512').update(value).digest('hex')
const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean) : []),
])
registry.set('TR-882041', makeHash('DEMO-TR-882041-ARJUN-MEHTA'))
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true)
      return
    }
    callback(new Error(`Origin ${origin} not allowed by CORS`))
  },
  credentials: true,
}))
app.use(express.json({ limit: process.env.AI_BODY_LIMIT || '12mb' }))
const analyzeWithOllama = async ({ image, documentType }) => {
  const response = await fetch(`${process.env.OLLAMA_URL || 'http://127.0.0.1:11434'}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'qwen2.5vl:3b', prompt: `Analyze this ${documentType} for OCR fields and visible tampering. Return strict JSON with fields, riskLevel, findings.`, images: [image], stream: false, format: 'json' }) })
  if (!response.ok) throw new Error('Ollama unavailable')
  return { provider: 'ollama-local', result: await response.json() }
}
const analyzeWithGemini = async ({ image, documentType }) => {
  if (!process.env.GEMINI_API_KEY) throw new Error('Gemini API key not configured')
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: `Analyze this ${documentType} for OCR fields and visible tampering. Return strict JSON with fields, riskLevel, findings.` }, { inline_data: { mime_type: 'image/jpeg', data: image } }] }] }) })
  if (!response.ok) throw new Error('Gemini unavailable')
  return { provider: 'gemini', result: await response.json() }
}
const analyzeWithOpenAI = async ({ image, documentType }) => {
  if (!process.env.OPENAI_API_KEY) throw new Error('OpenAI API key not configured')
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'
  const response = await fetch(`${process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify({ model, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: [{ type: 'text', text: `Analyze this ${documentType} for OCR fields and visible tampering. Return strict JSON with fields, riskLevel, findings.` }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } }] }] }) })
  if (!response.ok) throw new Error('OpenAI unavailable')
  return { provider: 'openai', result: await response.json() }
}
app.post('/api/ai/analyze', async (request, response) => {
  const { image, documentType, provider = 'ollama' } = request.body || {}
  if (typeof image !== 'string' || !image || typeof documentType !== 'string') return response.status(400).json({ error: 'image and documentType are required' })
  try { return response.json(provider === 'gemini' ? await analyzeWithGemini({ image, documentType }) : provider === 'openai' ? await analyzeWithOpenAI({ image, documentType }) : await analyzeWithOllama({ image, documentType })) } catch (error) { return response.status(503).json({ provider, error: error instanceof Error ? error.message : 'AI provider unavailable' }) }
})
const mrzValue = (character) => character === '<' ? 0 : Number.isNaN(Number(character)) ? character.charCodeAt(0) - 55 : Number(character)
const mrzChecksum = (value) => { let total = 0; const weights = [7, 3, 1]; for (let index = 0; index < value.length; index += 1) total += mrzValue(value[index]) * weights[index % 3]; return String(total % 10) }
const validateMrz = (mrz) => {
  if (typeof mrz !== 'string') return { present: false, valid: false, reason: 'MRZ not supplied' }
  const lines = mrz.toUpperCase().split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length !== 2 || lines.some((line) => line.length !== 44)) return { present: true, valid: false, reason: 'MRZ must contain two 44-character lines' }
  const second = lines[1]
  const checks = [{ value: second.slice(0, 9), check: second[9] }, { value: second.slice(13, 19), check: second[19] }, { value: second.slice(21, 27), check: second[27] }, { value: second.slice(28, 42), check: second[42] }]
  const valid = checks.every(({ value, check }) => check === mrzChecksum(value))
  return { present: true, valid, reason: valid ? 'MRZ checksums valid' : 'MRZ checksum mismatch' }
}
const calculateRisk = ({ expiryDate, mrz, tamperScore = 0, faceScore = 0, documents = 0 }) => {
  const reasons = []
  let risk = 0
  if (expiryDate && new Date(expiryDate) < new Date()) { risk += 45; reasons.push('Document expired') }
  const mrzResult = validateMrz(mrz)
  if (mrzResult.present && !mrzResult.valid) { risk += 35; reasons.push(mrzResult.reason) }
  if (Number(tamperScore) >= 0.5) { risk += 35; reasons.push('Tampering model flagged alteration') }
  if (Number(faceScore) > 0 && Number(faceScore) < 0.75) { risk += 30; reasons.push('Face similarity below review threshold') }
  if (documents < 5) { risk += 10; reasons.push('Required document set incomplete') }
  return { score: Math.min(100, risk), level: risk >= 60 ? 'high' : risk >= 25 ? 'review' : 'low', reasons, mrz: mrzResult }
}
app.get('/api/verification/challenge', (_request, response) => {
  const challengeId = crypto.randomUUID()
  const nonce = crypto.randomBytes(32).toString('base64url')
  challenges.set(challengeId, { nonce, expires: Date.now() + 60_000 })
  response.json({ challengeId, nonce, expiresIn: 60 })
})
app.post('/api/verification/match', (request, response) => {
  const { challengeId, vectorHash, recordId } = request.body || {}
  const challenge = challenges.get(challengeId)
  challenges.delete(challengeId)
  if (!challenge || challenge.expires < Date.now()) return response.status(400).json({ matched: false, error: 'Challenge expired' })
  if (typeof vectorHash !== 'string' || !/^[a-f0-9]{128}$/i.test(vectorHash)) return response.status(400).json({ matched: false, error: 'Invalid template commitment' })
  const registryHash = registry.get(recordId)
  const matched = Boolean(registryHash && crypto.timingSafeEqual(Buffer.from(vectorHash, 'hex'), Buffer.from(registryHash, 'hex')))
  auditLog.push({ event: 'registry-match', recordId: matched ? recordId : null, matched, at: new Date().toISOString() })
  response.json({ matched, recordId: matched ? recordId : null, verification: 'server-registry-match' })
})
app.post('/api/verification/validate', (request, response) => {
  const result = calculateRisk(request.body || {})
  auditLog.push({ event: 'document-validation', result, at: new Date().toISOString() })
  response.json({ ...result, verification: 'server-rules-engine' })
})
app.get('/api/health', (_request, response) => response.json({ status: 'ok', service: 'isolation-verification-api' }))
app.get('/api/audit', (_request, response) => response.json({ count: auditLog.length, events: auditLog.slice(-50) }))
app.listen(port, () => console.log(`Isolation verification API listening on http://localhost:${port}`))
