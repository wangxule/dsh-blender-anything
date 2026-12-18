import test from 'node:test'
import assert from 'node:assert/strict'
import { readBundledSkill, createBundledSkillProvider } from '../../src/skill.js'

test('bundled SKILL.md parses with a short catalog description', () => {
  const skill = readBundledSkill()
  assert.ok(skill, 'SKILL.md must parse')
  assert.equal(skill.name, 'blender-anything')
  assert.ok(skill.description.length > 80)
  assert.ok(skill.description.length < 500, `description is ${skill.description.length} chars; DSH truncates at 500`)
  assert.match(skill.content, /blender_anything_ingest/)
  assert.match(skill.content, /blender_anything_plan/)
  assert.match(skill.content, /blender_anything_run/)
  assert.match(skill.content, /blender_anything_review/)
})

test('skill provider exposes a listable and loadable candidate', async () => {
  const provider = createBundledSkillProvider()
  assert.ok(provider)
  assert.equal(provider.name, 'dsh-blender-anything')
  const listed = await provider.list({})
  assert.equal(listed.length, 1)
  assert.equal(listed[0].name, 'blender-anything')
  assert.equal(listed[0].invocation.modelInvocable, true)
  assert.equal(listed[0].invocation.userInvocable, true)
  assert.equal(listed[0].source, 'bundled')
  const loaded = await provider.get(listed[0], {})
  assert.equal(loaded.name, 'blender-anything')
  assert.match(loaded.content, /Measure first, model second/)
  assert.ok(loaded.resourceBase?.kind === 'directory')
})
