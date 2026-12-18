import { assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'

// Some DSH versions render an entire tool as unknown for one unsupported
// constraint. Keep the original schema for execution and expose limits as hints.
const limits = new Set([
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'uniqueItems',
  'minProperties', 'maxProperties',
])

function describeLimits(schema) {
  if (!schema || typeof schema !== 'object') return schema
  const result = { ...schema }
  const hints = []
  for (const [name, value] of Object.entries(schema)) {
    if (limits.has(name)) {
      hints.push(`${name}=${JSON.stringify(value)}`)
      delete result[name]
    } else if (name === 'properties' && value) {
      result.properties = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, describeLimits(child)]))
    } else if (name === 'items' || name === 'additionalProperties') {
      result[name] = describeLimits(value)
    } else if (name === 'oneOf' && Array.isArray(value)) {
      result.oneOf = value.map(describeLimits)
    }
  }
  if (hints.length) result.description = [schema.description, hints.join(', ')].filter(Boolean).join(' ')
  return result
}

export function toolParameterSchema(schema) {
  try {
    assertSupportedJsonSchema(schema)
    return schema
  } catch {
    const projected = describeLimits(schema)
    try {
      assertSupportedJsonSchema(projected)
      return projected
    } catch {
      return schema
    }
  }
}
