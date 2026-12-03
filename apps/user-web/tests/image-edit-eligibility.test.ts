import assert from 'node:assert/strict'
import { canEditGeneratedImage } from '../src/components/chat/imageEditEligibility'
const generated = { image_model_id: 'image-model', object_path: 'generated/one.png', url: 'https://files.example/one.png?old=1', content_type: 'image/png' }
assert.equal(canEditGeneratedImage([generated], 'https://files.example/one.png?new=1'), true)
assert.equal(canEditGeneratedImage([generated], 'https://files.example/other.png'), false)
assert.equal(canEditGeneratedImage([generated], 'https://files.example/one.png', 'other.png'), false)
assert.equal(canEditGeneratedImage([generated], 'https://files.example/one.png', generated.object_path), true)
assert.equal(canEditGeneratedImage([{ ...generated, image_model_id: undefined }], generated.url), false)
assert.equal(canEditGeneratedImage([], generated.url), false)
assert.equal(canEditGeneratedImage([generated], 'data:image/svg+xml,<svg/>'), false)
assert.equal(canEditGeneratedImage([{ ...generated, object_path: 'diagram.svg', content_type: 'image/svg+xml' }], generated.url), false)
assert.equal(canEditGeneratedImage([generated], 'https://files.example/diagram.svg'), false)
assert.equal(canEditGeneratedImage([generated], 'https://other.example/one.png'), false)
console.log('Generated image eligibility checks passed')
