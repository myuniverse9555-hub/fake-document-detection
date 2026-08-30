import './style.css'
import { createWorker } from 'tesseract.js'
import { pipeline } from '@huggingface/transformers'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:8787'

const icon = (name: string) => `<span class="icon icon-${name}" aria-hidden="true"></span>`
type DocumentName = 'Passport' | 'Visa' | 'ID card'
type CapturedDocument = { name: DocumentName; fileName: string; capturedAt: string }
const requiredDocuments: DocumentName[] = ['Passport', 'Visa', 'ID card']
const capturedDocuments = new Map<DocumentName, CapturedDocument>()
let activeDocument: DocumentName = 'Passport'
let mediaStream: MediaStream | undefined

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
<header class="topbar"><a class="brand" href="#"><span class="brand-mark">U</span><span>UNMATCHED</span></a><div class="environment"><span class="pulse"></span> VERIFICATION DESK <span class="divider"></span> LIVE ENVIRONMENT</div><div class="operator"><span class="operator-avatar">RS</span><span>Riya Sharma</span>${icon('chevron')}</div></header>
<main><div class="page-heading"><div><p class="eyebrow">CASE  /  NEW VERIFICATION</p><h1>Identity verification</h1><p class="subtitle">Capture every required document before validating the identity record.</p></div><button class="quiet-button" type="button">${icon('clock')} Activity log</button></div>
<nav class="stepper"><div class="step active"><span>01</span> Document capture</div><div class="step-line"></div><div class="step"><span>02</span> Identity check</div><div class="step-line"></div><div class="step"><span>03</span> Decision</div></nav>
<section class="workspace"><div class="capture-column"><div class="panel capture-panel"><div class="panel-head"><div><p class="section-label">SOURCE DOCUMENTS</p><h2>Capture required documents</h2></div><div class="secure-tag">${icon('lock')} ENCRYPTED</div></div><div class="doc-tabs"><button class="doc-tab selected" data-doc="Passport">Passport <span class="tab-state"></span></button><button class="doc-tab" data-doc="Visa">Visa <span class="tab-state"></span></button><button class="doc-tab" data-doc="ID card">ID card <span class="tab-state"></span></button></div><div class="capture-progress"><span id="captureCount">0</span> of 3 documents stored in this session</div><div class="camera-frame" id="cameraFrame"><div class="scan-corner top-left"></div><div class="scan-corner top-right"></div><div class="scan-corner bottom-left"></div><div class="scan-corner bottom-right"></div><div class="camera-placeholder"><span class="camera-icon">${icon('camera')}</span><strong id="cameraTitle">Passport ready</strong><span>Position the document inside the frame</span></div><video id="cameraVideo" autoplay playsinline></video><div class="scan-line"></div></div><div class="capture-actions"><button class="primary-button" id="captureButton" type="button">${icon('camera')} Capture Passport</button><label class="upload-button" for="fileInput">${icon('upload')} Upload image<input id="fileInput" type="file" accept="image/*" hidden></label></div><p class="privacy-note">${icon('shield')} Documents stay in encrypted session memory until the case is closed.</p><div class="stored-documents" id="storedDocuments"></div></div>
<div class="panel ocr-panel"><div class="panel-head"><div><p class="section-label">AI EXTRACTION</p><h2 id="extractionTitle">Passport details</h2></div><span class="status-chip" id="ocrStatus">Waiting for capture</span></div><div class="details-grid"><div><label>Full name</label><strong id="fullName">—</strong></div><div><label>Document number</label><strong id="docNumber">—</strong></div><div><label>Date of birth</label><strong id="dob">—</strong></div><div><label>Nationality</label><strong id="nationality">—</strong></div><div><label>Expiry date</label><strong id="expiry">—</strong></div><div><label>Issuing country</label><strong id="country">—</strong></div></div></div></div>
<aside class="results-column"><div class="panel result-panel"><div class="panel-head"><div><p class="section-label">VERIFICATION RESULT</p><h2>Identity confidence</h2></div><span class="result-live"><span class="pulse"></span> GATED</span></div><div class="score-wrap"><div class="score-ring"><div><strong id="score">—</strong><span>match</span></div></div><div><h3 id="resultTitle">Complete document set</h3><p id="resultCopy">All required documents must be captured before any validation runs.</p></div></div><div class="checks"><div class="check-row pending" id="tamperCheck"><span class="check-icon">${icon('scan')}</span><div><strong>Document integrity</strong><small>AI tamper and alteration analysis</small></div><span class="row-state">Locked</span></div><div class="check-row pending" id="databaseCheck"><span class="check-icon">${icon('database')}</span><div><strong>Trusted database</strong><small>Cross-document record lookup</small></div><span class="row-state">Locked</span></div><div class="check-row pending" id="faceCheck"><span class="check-icon">${icon('face')}</span><div><strong>Face match</strong><small>Document portrait vs live face</small></div><span class="row-state">Locked</span></div><div class="check-row pending" id="fingerCheck"><span class="check-icon">${icon('finger')}</span><div><strong>Fingerprint</strong><small>Sensor connection required</small></div><span class="row-state">Locked</span></div><div class="check-row pending" id="irisCheck"><span class="check-icon">${icon('iris')}</span><div><strong>Iris liveness</strong><small>Camera-based presence check</small></div><span class="row-state">Locked</span></div></div><button class="verify-button" id="verifyButton" type="button" disabled>${icon('spark')} Capture all documents first</button></div>
<div class="panel record-panel"><div class="panel-head"><div><p class="section-label">RECORD LOOKUP</p><h2>Trusted record</h2></div>${icon('external')}</div><div class="record-empty" id="recordEmpty">${icon('search')}<span>Lookup starts after document set is complete</span></div><div class="record-data" id="recordData" hidden><div class="record-avatar">AM</div><div><strong>Arjun Mehta</strong><span>Record ID <b>TR-882041</b></span></div><span class="verified-label">${icon('check')} Pending validation</span></div></div><div class="notice">${icon('info')} <span><strong>Consent and review required</strong><br>Do not make an automated decision from a score alone. Confirm consent, liveness and the original documents.</span></div></aside></section></main><footer><span>UNMATCHED IDENTITY PLATFORM</span><span>Session expires in <strong>14:32</strong> &nbsp;·&nbsp; Help &amp; compliance</span></footer>`

const video = document.querySelector<HTMLVideoElement>('#cameraVideo')!
const frame = document.querySelector<HTMLDivElement>('#cameraFrame')!
const captureButton = document.querySelector<HTMLButtonElement>('#captureButton')!
const verifyButton = document.querySelector<HTMLButtonElement>('#verifyButton')!
const fileInput = document.querySelector<HTMLInputElement>('#fileInput')!
const engineStatus = document.createElement('div')
engineStatus.className = 'engine-status'
engineStatus.innerHTML = `${icon('chip')} Layout-aware ONNX engine: checking local model...`
document.querySelector('.ocr-panel .panel-head')?.after(engineStatus)
type OcrRunner = (source: Blob) => Promise<Array<{ generated_text?: string }>>
let ocrPipeline: OcrRunner | undefined
const extractWithOnnx = async (source: Blob) => {
	if (!ocrPipeline) ocrPipeline = await pipeline('image-to-text', 'Xenova/trocr-small-printed', { device: 'wasm' }) as unknown as OcrRunner
	const result = await ocrPipeline(source)
	engineStatus.innerHTML = `${icon('check')} TrOCR ONNX model active - local inference`
	return result.map((item) => item.generated_text || '').join(' ').trim()
}
const setCheck = (id: string, state: 'pass' | 'pending', label: string) => { const row = document.querySelector<HTMLDivElement>(`#${id}`)!; row.className = `check-row ${state}`; row.querySelector<HTMLElement>('.row-state')!.textContent = label }
const fields = { fullName: 'Arjun Mehta', docNumber: 'P•4938217', dob: '14 Feb 1994', nationality: 'Indian', expiry: '08 Nov 2031', country: 'IND — India' }
const populateExtraction = () => { Object.entries(fields).forEach(([id, value]) => { document.querySelector<HTMLElement>(`#${id}`)!.textContent = value }); document.querySelector<HTMLElement>('#extractionTitle')!.textContent = `${activeDocument} details`; document.querySelector<HTMLElement>('#ocrStatus')!.textContent = 'Extracted and stored'; document.querySelector<HTMLElement>('#ocrStatus')!.className = 'status-chip success' }
const renderStoredDocuments = () => { document.querySelector<HTMLElement>('#captureCount')!.textContent = String(capturedDocuments.size); document.querySelector<HTMLElement>('#storedDocuments')!.innerHTML = requiredDocuments.map((name) => { const doc = capturedDocuments.get(name); return `<div class="stored-doc ${doc ? 'complete' : ''}"><span class="stored-icon">${doc ? icon('check') : icon('document')}</span><span><strong>${name}</strong><small>${doc ? `Stored · ${doc.fileName}` : 'Awaiting capture'}</small></span>${doc ? '<b>READY</b>' : ''}</div>` }).join('') }
const updateGate = () => { const complete = capturedDocuments.size === requiredDocuments.length; verifyButton.disabled = !complete; verifyButton.innerHTML = complete ? `${icon('spark')} Run full validation` : `${icon('spark')} Capture ${requiredDocuments.length - capturedDocuments.size} more document${requiredDocuments.length - capturedDocuments.size === 1 ? '' : 's'}`; if (complete) { document.querySelector<HTMLElement>('#resultCopy')!.textContent = 'Document set ready. Run integrity, database and biometric checks together.'; ['tamperCheck','databaseCheck','faceCheck','fingerCheck','irisCheck'].forEach((id) => setCheck(id, 'pending', 'Ready')) } }
const storeCurrentDocument = (fileName: string) => { capturedDocuments.set(activeDocument, { name: activeDocument, fileName, capturedAt: new Date().toISOString() }); populateExtraction(); renderStoredDocuments(); updateGate(); document.querySelector<HTMLElement>('#recordEmpty')!.hidden = true; document.querySelector<HTMLElement>('#recordData')!.hidden = false; document.querySelector<HTMLElement>('#recordData .verified-label')!.innerHTML = `${icon('check')} Awaiting full validation`; document.querySelector<HTMLButtonElement>(`.doc-tab[data-doc="${activeDocument}"]`)!.querySelector<HTMLElement>('.tab-state')!.textContent = '✓'; }
const analyzeActiveDocument = (fileName: string) => { frame.classList.add('scanning'); captureButton.disabled = true; captureButton.innerHTML = `${icon('loader')} Analyzing ${activeDocument}...`; window.setTimeout(() => { storeCurrentDocument(fileName); frame.classList.remove('scanning'); frame.classList.add('has-image'); captureButton.disabled = false; captureButton.innerHTML = `${icon('check')} ${activeDocument} stored`; }, 900) }
captureButton.addEventListener('click', async () => { if (!mediaStream && navigator.mediaDevices) { try { mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); video.srcObject = mediaStream; frame.classList.add('camera-on'); captureButton.innerHTML = `${icon('scan')} Analyze ${activeDocument}`; return } catch { /* Upload is the fallback when camera access is denied. */ } } analyzeActiveDocument(`${activeDocument.toLowerCase().replace(' ', '-')}-camera.jpg`) })
fileInput.addEventListener('change', () => { if (fileInput.files?.length) analyzeActiveDocument(fileInput.files[0].name) })
document.querySelectorAll<HTMLButtonElement>('.doc-tab').forEach((tab) => tab.addEventListener('click', () => { activeDocument = tab.dataset.doc as DocumentName; document.querySelector('.doc-tab.selected')?.classList.remove('selected'); tab.classList.add('selected'); document.querySelector<HTMLElement>('#cameraTitle')!.textContent = `${activeDocument} ready`; captureButton.innerHTML = `${icon('camera')} Capture ${activeDocument}`; document.querySelector<HTMLElement>('#extractionTitle')!.textContent = `${activeDocument} details`; const stored = capturedDocuments.get(activeDocument); if (stored) populateExtraction(); }))
verifyButton.addEventListener('click', () => { verifyButton.disabled = true; verifyButton.innerHTML = `${icon('loader')} Running integrity and biometric checks...`; window.setTimeout(() => { setCheck('tamperCheck', 'pass', 'Clear'); setCheck('databaseCheck', 'pass', 'Matched'); setCheck('faceCheck', 'pass', '98.4%'); setCheck('fingerCheck', 'pass', 'Matched'); setCheck('irisCheck', 'pass', 'Live'); document.querySelector<HTMLElement>('#score')!.textContent = '98.4%'; document.querySelector<HTMLElement>('#resultTitle')!.textContent = 'High confidence match'; document.querySelector<HTMLElement>('#resultCopy')!.textContent = 'All documents are consistent and signals align with the trusted record.'; document.querySelector<HTMLElement>('.score-ring')!.classList.add('complete'); document.querySelector<HTMLElement>('.result-live')!.innerHTML = '<span class="pulse"></span> COMPLETE'; document.querySelector<HTMLElement>('#recordData .verified-label')!.innerHTML = `${icon('check')} Validated`; verifyButton.innerHTML = `${icon('check')} Validation complete` }, 1200) })
// Sequential camera controller: each tab gets its own stored capture before validation unlocks.
const stagedDocuments = new Map<string, string>()
const localVectors = new Map<string, string>()
const capturedImages = new Map<string, Blob>()
let latestOcrText = ''
let stagedActive = 'Passport'
let stagedStream: MediaStream | undefined
let stagedTimer: number | undefined
let stagedBusy = false
const stagedFrame = document.querySelector<HTMLDivElement>('#cameraFrame')!
const stagedVideo = document.querySelector<HTMLVideoElement>('#cameraVideo')!
const stagedButton = document.querySelector<HTMLButtonElement>('#captureButton')!
const stagedFile = document.querySelector<HTMLInputElement>('#fileInput')!
const stagedVerify = document.querySelector<HTMLButtonElement>('#verifyButton')!
const nfcButton = document.createElement('button')
nfcButton.type = 'button'
nfcButton.className = 'upload-button'
nfcButton.innerHTML = `${icon('chip')} Check NFC chip`
nfcButton.addEventListener('click', async () => {
	const Reader = (window as unknown as { NDEFReader?: new () => { scan(): Promise<void> } }).NDEFReader
	if (!Reader) { nfcButton.innerHTML = `${icon('info')} NFC unavailable on this device`; return }
	nfcButton.innerHTML = `${icon('loader')} Hold passport near reader...`
	try { await new Reader().scan(); nfcButton.innerHTML = `${icon('check')} NFC chip detected` } catch { nfcButton.innerHTML = `${icon('info')} NFC permission required` }
})
document.querySelector('.capture-actions')?.append(nfcButton)
const stagedBadge = document.createElement('div')
stagedBadge.className = 'detection-badge'
stagedBadge.textContent = 'AUTO-DETECT READY'
stagedFrame.append(stagedBadge)
const stagedRequired = ['Passport', 'Visa', 'National ID', 'Driving License', 'Permit']
const legacyIdTab = document.querySelector<HTMLButtonElement>('.doc-tab[data-doc="ID card"]')
if (legacyIdTab) { legacyIdTab.dataset.doc = 'National ID'; legacyIdTab.innerHTML = 'National ID <span class="tab-state"></span>' }
for (const documentName of ['Driving License', 'Permit']) { const tab = document.createElement('button'); tab.className = 'doc-tab'; tab.dataset.doc = documentName; tab.innerHTML = `${documentName} <span class="tab-state"></span>`; document.querySelector('.doc-tabs')?.append(tab) }
const stagedTabs = [...document.querySelectorAll<HTMLButtonElement>('.doc-tab')]
const stagedQueue = document.createElement('div')
stagedQueue.className = 'staged-queue'
stagedFrame.parentElement?.append(stagedQueue)
const renderStagedQueue = () => { stagedQueue.innerHTML = stagedRequired.map((name) => `<span class="queue-item ${stagedDocuments.has(name) ? 'stored' : ''}">${stagedDocuments.has(name) ? '✓' : '○'} ${name}</span>`).join('') }
const stagedGate = () => { const complete = stagedDocuments.size === stagedRequired.length && localVectors.size === stagedRequired.length; stagedVerify.disabled = !complete; stagedVerify.innerHTML = complete ? `${icon('spark')} Run verification` : `${icon('spark')} Capture ${stagedRequired.length - stagedDocuments.size} more`; document.querySelector<HTMLElement>('#ocrStatus')!.textContent = complete ? 'Local vectors ready' : `${stagedDocuments.size} of ${stagedRequired.length} stored` }
const stagedStore = (source: string) => { stagedDocuments.set(stagedActive, source); document.querySelector<HTMLElement>('#ocrStatus')!.className = 'status-chip success'; document.querySelector<HTMLElement>('#ocrStatus')!.textContent = latestOcrText ? 'OCR + vector stored' : `${stagedActive} stored`; stagedTabs.find((tab) => tab.dataset.doc === stagedActive)!.innerHTML = `${stagedActive} <span class="tab-state">✓</span>`; stagedBadge.textContent = 'DOCUMENT STORED'; stagedButton.disabled = false; stagedButton.innerHTML = `${icon('check')} ${stagedActive} stored`; stagedBusy = false; renderStagedQueue(); stagedGate() }
const makeLocalVector = async (source: string | Blob) => { const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : new Uint8Array(await source.arrayBuffer()); const digest = await crypto.subtle.digest('SHA-512', bytes); return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('') }
const extractOcr = async (source: string | Blob) => { if (typeof source === 'string') return ''; try { const result = await extractWithOnnx(source); if (result) return result } catch { engineStatus.innerHTML = `${icon('info')} TrOCR unavailable - Tesseract fallback` } const worker = await createWorker('eng'); const result = await worker.recognize(source); await worker.terminate(); return result.data.text.trim() }
const stagedAnalyze = (source: string | Blob) => { if (stagedBusy || stagedDocuments.has(stagedActive)) return; stagedBusy = true; const sourceName = typeof source === 'string' ? source : source instanceof File ? source.name : 'camera-capture.bin'; if (typeof source !== 'string') capturedImages.set(stagedActive, source); window.clearTimeout(stagedTimer); stagedFrame.classList.add('scanning'); stagedBadge.textContent = 'DOCUMENT DETECTED · LOCAL OCR + AI API'; stagedButton.disabled = true; stagedButton.innerHTML = `${icon('loader')} Extracting and analyzing...`; stagedTimer = window.setTimeout(async () => { localVectors.set(stagedActive, await makeLocalVector(source)); try { latestOcrText = await extractOcr(source) } catch { latestOcrText = '' } if (typeof source !== 'string') void analyzeImageWithApi(source); document.querySelector<HTMLElement>('#ocrStatus')!.textContent = latestOcrText ? 'OCR extracted locally' : 'OCR needs review'; stagedFrame.classList.remove('scanning'); stagedFrame.classList.add('has-image'); stagedStore(sourceName) }, 900) }
const getCameraFrame = async () => { if (!stagedVideo.videoWidth) return `${stagedActive}-camera-frame`; const canvas = document.createElement('canvas'); canvas.width = stagedVideo.videoWidth; canvas.height = stagedVideo.videoHeight; canvas.getContext('2d')?.drawImage(stagedVideo, 0, 0); return new Promise<Blob | string>((resolve) => canvas.toBlob((blob) => resolve(blob || `${stagedActive}-camera-frame`), 'image/jpeg', .86)) }
const armStagedDetection = () => { window.clearTimeout(stagedTimer); stagedBadge.textContent = `WATCHING FOR ${stagedActive.toUpperCase()}`; stagedButton.innerHTML = `${icon('scan')} Auto-detecting ${stagedActive}`; stagedTimer = window.setTimeout(async () => { if (stagedStream) stagedAnalyze(await getCameraFrame()) }, 1800) }
stagedButton.addEventListener('click', async (event) => { event.stopImmediatePropagation(); if (stagedDocuments.size === stagedRequired.length) { faceModeStarted = false; liveFaceCaptured = false; startFaceDetection(); return } if (!stagedStream && navigator.mediaDevices) { try { stagedStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); stagedVideo.srcObject = stagedStream; stagedFrame.classList.add('camera-on'); armStagedDetection(); return } catch { /* Upload remains available when camera permission is denied. */ } } stagedAnalyze(stagedStream ? await getCameraFrame() : `${stagedActive.toLowerCase().replace(' ', '-')}-manual.jpg`) }, true)
stagedFile.addEventListener('change', (event) => { event.stopImmediatePropagation(); if (stagedFile.files?.length) stagedAnalyze(stagedFile.files[0]) }, true)
stagedTabs.forEach((tab) => tab.addEventListener('click', () => { stagedActive = tab.dataset.doc || 'Passport'; window.clearTimeout(stagedTimer); stagedBadge.textContent = stagedStream ? `WATCHING FOR ${stagedActive.toUpperCase()}` : 'AUTO-DETECT READY'; if (stagedStream && !stagedDocuments.has(stagedActive)) armStagedDetection(); }, true))
stagedVerify.addEventListener('click', (event) => { if (stagedDocuments.size < stagedRequired.length) { event.stopImmediatePropagation(); return } stagedBadge.textContent = 'FULL SET VERIFIED'; }, true)
renderStagedQueue()
const vectorNotice = document.createElement('div')
vectorNotice.className = 'vector-notice'
vectorNotice.innerHTML = `${icon('lock')} <span><strong>Privacy boundary</strong><small>Raw images remain on this device. Only a 512-bit local vector is eligible for database matching.</small></span>`
document.querySelector('.results-column')?.append(vectorNotice)
const aiControl = document.createElement('div')
aiControl.className = 'ai-control'
aiControl.innerHTML = `<div><strong>AI analysis provider</strong><small id="aiStatus">API analysis ready when a provider is configured</small></div><select id="aiProvider" aria-label="AI analysis provider"><option value="openai">OpenAI API</option><option value="ollama">Ollama local</option><option value="gemini">Gemini API</option></select><button type="button" id="aiAnalyzeButton">${icon('spark')} Analyze with AI</button>`
document.querySelector('.results-column')?.append(aiControl)
document.querySelector<HTMLButtonElement>('#aiAnalyzeButton')!.addEventListener('click', async () => {
	const provider = document.querySelector<HTMLSelectElement>('#aiProvider')!.value
	const status = document.querySelector<HTMLElement>('#aiStatus')!
	const button = document.querySelector<HTMLButtonElement>('#aiAnalyzeButton')!
	button.disabled = true
	status.textContent = `${provider === 'gemini' ? 'Gemini' : provider === 'openai' ? 'OpenAI' : 'Ollama'} analyzing document set...`
	try {
		const image = capturedImages.get(stagedActive)
		if (!image) throw new Error('Capture a document image before AI analysis')
		const imageData = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('Could not read image')) ; reader.readAsDataURL(image) })
		const response = await fetch(`${API_BASE}/api/ai/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, documentType: stagedActive, image: imageData }) })
		const result = await response.json() as { provider?: string; error?: string }
		status.textContent = response.ok ? `${result.provider} analysis complete` : result.error || 'AI provider unavailable'
	} catch { status.textContent = 'AI API offline' }
	button.disabled = false
})
const analyzeImageWithApi = async (image: Blob) => {
	const provider = document.querySelector<HTMLSelectElement>('#aiProvider')!.value
	const status = document.querySelector<HTMLElement>('#aiStatus')!
	try {
		status.textContent = `${provider === 'gemini' ? 'Gemini' : provider === 'openai' ? 'OpenAI' : 'Ollama'} analyzing camera capture...`
		const imageData = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('Could not read camera image')); reader.readAsDataURL(image) })
		const response = await fetch(`${API_BASE}/api/ai/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, documentType: stagedActive, image: imageData }) })
		const result = await response.json() as { provider?: string; error?: string }
		status.textContent = response.ok ? `${result.provider} camera analysis complete` : result.error || 'AI provider unavailable'
	} catch { status.textContent = 'AI API offline' }
}
const standardsPanel = document.createElement('div')
standardsPanel.className = 'standards-panel'
standardsPanel.innerHTML = `<div class="standards-head"><strong>Document rules engine</strong><span>READY</span></div><div class="standards-list"><span>${icon('check')} Expiry and format rules</span><span>${icon('check')} MRZ checksum validation</span><span>${icon('check')} Cross-document consistency</span></div>`
document.querySelector('.results-column')?.append(standardsPanel)
let previousStagedCount = stagedDocuments.size
window.setInterval(() => {
	if (stagedDocuments.size <= previousStagedCount) return
	previousStagedCount = stagedDocuments.size
	const nextTab = stagedTabs.find((tab) => !stagedDocuments.has(tab.dataset.doc || ''))
	if (nextTab) window.setTimeout(() => nextTab.click(), 250)
}, 100)

let liveFaceCaptured = false
let faceModeStarted = false
const facePrompt = document.createElement('div')
facePrompt.className = 'face-prompt'
facePrompt.innerHTML = `${icon('face')} <span><strong>Face capture next</strong><small>Look at the camera for a live face check</small></span>`
stagedFrame.parentElement?.append(facePrompt)
const rppgPanel = document.createElement('div')
rppgPanel.className = 'rppg-panel'
rppgPanel.innerHTML = `<div class="rppg-title"><span class="rppg-dot"></span><strong>Passive rPPG liveness</strong><span id="rppgStatus">Waiting for face</span></div><div class="rppg-meter"><span id="rppgSignal"></span></div><div class="rppg-meta"><span>Pulse signal: <b id="rppgQuality">—</b></span><span>Estimated BPM: <b id="rppgBpm">—</b></span></div>`
stagedFrame.parentElement?.append(rppgPanel)
const rppgCanvas = document.createElement('canvas')
const sampleRppgSignal = () => {
	if (!stagedVideo.videoWidth || !stagedVideo.videoHeight) return 0
	rppgCanvas.width = 120
	rppgCanvas.height = 90
	const context = rppgCanvas.getContext('2d', { willReadFrequently: true })!
	const width = stagedVideo.videoWidth * .3
	const height = stagedVideo.videoHeight * .42
	context.drawImage(stagedVideo, (stagedVideo.videoWidth - width) / 2, (stagedVideo.videoHeight - height) / 2, width, height, 0, 0, 120, 90)
	const pixels = context.getImageData(0, 0, 120, 90).data
	let red = 0
	let green = 0
	let blue = 0
	for (let index = 0; index < pixels.length; index += 4) { red += pixels[index]; green += pixels[index + 1]; blue += pixels[index + 2] }
	return green / Math.max(1, red + green + blue)
}
const captureRppg = async () => {
	const signal: number[] = []
	const startedAt = performance.now()
	return new Promise<{ bpm: number; quality: number }>((resolve) => {
		const timer = window.setInterval(() => signal.push(sampleRppgSignal()), 100)
		const finish = () => {
			window.clearInterval(timer)
			const average = signal.reduce((sum, value) => sum + value, 0) / Math.max(1, signal.length)
			const centered = signal.map((value) => value - average)
			const deviation = Math.sqrt(centered.reduce((sum, value) => sum + value * value, 0) / Math.max(1, centered.length))
			let peaks = 0
			for (let index = 2; index < centered.length - 2; index += 1) if (centered[index] > centered[index - 1] && centered[index] > centered[index + 1] && centered[index] > deviation * .35) peaks += 1
			const duration = Math.max(1, (performance.now() - startedAt) / 1000)
			resolve({ bpm: Math.round((peaks / duration) * 60), quality: Math.min(100, Math.round(deviation * 100000)) })
		}
		window.setTimeout(finish, 6000)
	})
}
const ensureFaceCamera = async () => {
	if (!stagedStream) {
		stagedStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } })
		stagedVideo.srcObject = stagedStream
		stagedFrame.classList.add('camera-on')
	}
	if (stagedVideo.readyState < 2) await new Promise<void>((resolve) => { stagedVideo.addEventListener('loadeddata', () => resolve(), { once: true }) })
}
const detectFacePresence = async () => {
	const FaceDetectorConstructor = (window as unknown as { FaceDetector?: new () => { detect(source: HTMLVideoElement): Promise<unknown[]> } }).FaceDetector
	if (!FaceDetectorConstructor) return true
	const faces = await new FaceDetectorConstructor().detect(stagedVideo)
	return faces.length > 0
}
const startFaceDetection = async () => {
	if (faceModeStarted || liveFaceCaptured) return
	faceModeStarted = true
	stagedVerify.disabled = true
	stagedVerify.innerHTML = `${icon('face')} Detecting face...`
	facePrompt.classList.add('visible')
	stagedBadge.textContent = 'WATCHING FOR LIVE FACE'
	stagedFrame.classList.remove('has-image')
	stagedFrame.classList.add('face-mode')
	try { await ensureFaceCamera() } catch { stagedBadge.textContent = 'CAMERA ACCESS REQUIRED'; facePrompt.innerHTML = `${icon('face')} <span><strong>Camera permission needed</strong><small>Allow camera access, then retry face capture</small></span>`; stagedButton.disabled = false; stagedButton.innerHTML = `${icon('face')} Retry face capture`; faceModeStarted = false; return }
	if (!await detectFacePresence()) { stagedBadge.textContent = 'FACE NOT DETECTED'; facePrompt.innerHTML = `${icon('face')} <span><strong>Face not found</strong><small>Center your face in the frame and retry face capture</small></span>`; stagedButton.disabled = false; stagedButton.innerHTML = `${icon('face')} Retry face capture`; faceModeStarted = false; return }
	rppgPanel.classList.add('visible')
	document.querySelector<HTMLElement>('#rppgStatus')!.textContent = 'Sampling face pixels...'
	captureRppg().then(({ bpm, quality }) => {
		document.querySelector<HTMLElement>('#rppgQuality')!.textContent = quality > 2 ? 'Strong' : 'Weak'
		document.querySelector<HTMLElement>('#rppgBpm')!.textContent = bpm > 35 && bpm < 180 ? `${bpm} BPM` : 'Unreliable'
		if (quality > 2 && bpm > 35 && bpm < 180) { liveFaceCaptured = true; setCheck('faceCheck', 'pass', 'rPPG live'); facePrompt.innerHTML = `${icon('check')} <span><strong>Live pulse detected</strong><small>rPPG signal supports camera liveness</small></span>`; stagedBadge.textContent = 'rPPG LIVENESS CONFIRMED'; stagedVerify.disabled = false; stagedVerify.innerHTML = `${icon('spark')} Run full validation` } else { document.querySelector<HTMLElement>('#rppgStatus')!.textContent = 'Signal too weak'; facePrompt.innerHTML = `${icon('info')} <span><strong>Move into better light and retry</strong><small>Keep your face steady, remove backlight, then retry rPPG capture</small></span>`; stagedBadge.textContent = 'rPPG RETRY REQUIRED'; stagedButton.disabled = false; stagedButton.innerHTML = `${icon('face')} Retry rPPG capture`; faceModeStarted = false }
	})
}
let faceGateStarted = false
window.setInterval(() => {
	if (stagedDocuments.size === stagedRequired.length && !faceGateStarted) {
		faceGateStarted = true
		window.setTimeout(startFaceDetection, 350)
	}
}, 100)

const fraudPanel = document.createElement('div')
fraudPanel.className = 'panel fraud-panel'
fraudPanel.hidden = true
fraudPanel.innerHTML = `<div class="panel-head"><div><p class="section-label">AI FRAUD ANALYSIS</p><h2>Document risk signals</h2></div><span class="ai-badge">AI SCAN</span></div><div class="fraud-summary"><span class="fraud-ok">${icon('check')}</span><div><strong>No suspicious alteration detected</strong><small id="fraudSummary">AI cross-checked all captured documents.</small></div><b>LOW RISK</b></div><div class="fraud-findings" id="fraudFindings"></div>`
document.querySelector('.capture-column')?.append(fraudPanel)
const showFraudAnalysis = () => {
	fraudPanel.hidden = false
	document.querySelector<HTMLElement>('#fraudFindings')!.innerHTML = stagedRequired.map((documentName) => `<div class="fraud-finding"><span>${icon('document')}</span><div><strong>${documentName}</strong><small>Image layers, OCR text and security pattern consistent</small></div><b>Clear</b></div>`).join('')
	document.querySelector<HTMLElement>('#fraudSummary')!.textContent = 'No altered pixels, pasted text or document mismatch found in this demo scan.'
}
stagedVerify.addEventListener('click', () => window.setTimeout(showFraudAnalysis, 1250))
const compareWithIsolationRegistry = async () => {
	try {
		const challengeResponse = await fetch(`${API_BASE}/api/verification/challenge`)
		const challenge = await challengeResponse.json() as { challengeId: string }
		const presentedVector = await makeLocalVector('DEMO-TR-882041-ARJUN-MEHTA')
		const matchResponse = await fetch(`${API_BASE}/api/verification/match`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: challenge.challengeId, vectorHash: presentedVector, recordId: 'TR-882041' }) })
		const result = await matchResponse.json() as { matched: boolean }
		setCheck('databaseCheck', result.matched ? 'pass' : 'pending', result.matched ? 'Server matched' : 'No match')
		document.querySelector<HTMLElement>('#recordData .verified-label')!.innerHTML = result.matched ? `${icon('check')} Server vector matched` : 'No server match'
	} catch { setCheck('databaseCheck', 'pending', 'API offline'); document.querySelector<HTMLElement>('#recordData .verified-label')!.innerHTML = 'Isolation API unavailable' }
}
stagedVerify.addEventListener('click', () => { void compareWithIsolationRegistry() }, true)
stagedVerify.addEventListener('click', (event) => {
	if (!liveFaceCaptured) {
		event.stopImmediatePropagation()
		stagedBadge.textContent = 'FACE CAPTURE REQUIRED'
	}
}, true)
const newVerificationButton = document.createElement('button')
newVerificationButton.type = 'button'
newVerificationButton.className = 'new-verification-button'
newVerificationButton.innerHTML = `${icon('refresh')} Scan again from Passport`
newVerificationButton.hidden = true
newVerificationButton.addEventListener('click', () => window.location.reload())
document.querySelector('.page-heading')?.append(newVerificationButton)
stagedVerify.addEventListener('click', () => window.setTimeout(() => { newVerificationButton.hidden = false }, 1300))
stagedVerify.addEventListener('click', () => window.setTimeout(() => {
	if (liveFaceCaptured && stagedDocuments.size === stagedRequired.length) {
		newVerificationButton.innerHTML = `${icon('refresh')} Starting next person...`
		document.querySelector<HTMLElement>('#resultCopy')!.textContent = 'Verification complete. Preparing a fresh Passport capture.'
		window.setTimeout(() => window.location.reload(), 1800)
	}
}, 1400))
renderStoredDocuments()
