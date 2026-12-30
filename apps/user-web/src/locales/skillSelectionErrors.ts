const messages: Record<string, { zh: string; en: string }> = {
  knowledge_reference_unavailable: { zh: "\u5f15\u7528\u7684\u77e5\u8bc6\u8d44\u6599\u5df2\u4e0d\u53ef\u7528\uff0c\u8bf7\u79fb\u9664\u5f15\u7528\u6216\u68c0\u67e5\u8bbf\u95ee\u6743\u9650\u3002", en: "The referenced material is unavailable. Remove the reference or check your access." },
  skill_unavailable: { zh: "\u5f53\u524d\u4f1a\u8bdd\u65e0\u6cd5\u4f7f\u7528\u8be5\u6280\u80fd\u3002\u8bf7\u68c0\u67e5\u6280\u80fd\u662f\u5426\u5df2\u53d1\u5e03\u3001\u6240\u9700\u5de5\u5177\u662f\u5426\u53ef\u7528\uff0c\u518d\u91cd\u65b0\u9009\u62e9\u3002", en: "This Skill is unavailable in this session. Check that it is published and its tools are available, then select it again." },
  skill_no_instructions: { zh: "\u8be5\u6280\u80fd\u7f3a\u5c11\u6267\u884c\u6307\u4ee4\u3002\u8bf7\u8865\u5145\u6307\u4ee4\u540e\u91cd\u65b0\u53d1\u5e03\u3002", en: "Add instructions to this Skill and publish it again." },
  skill_no_steps: { zh: "\u8be5\u5de5\u4f5c\u6d41\u7f3a\u5c11\u53ef\u6267\u884c\u6b65\u9aa4\u3002\u8bf7\u6dfb\u52a0\u6b65\u9aa4\u540e\u91cd\u65b0\u53d1\u5e03\u3002", en: "Add executable steps to this workflow and publish it again." },
  skill_no_style: { zh: "\u8be5\u5de5\u4f5c\u6d41\u7ed1\u5b9a\u7684\u5199\u4f5c\u89c4\u8303\u4e0d\u53ef\u7528\u3002\u8bf7\u68c0\u67e5\u7ed1\u5b9a\u548c\u8bbf\u95ee\u6743\u9650\u3002", en: "Check the writing standard linked to this workflow and your access to it." },
  skill_missing_tool: { zh: "\u8be5\u5de5\u4f5c\u6d41\u6240\u9700\u7684\u5de5\u5177\u4e0d\u53ef\u7528\u3002\u8bf7\u68c0\u67e5\u5de5\u5177\u7ed1\u5b9a\u548c\u4f7f\u7528\u6743\u9650\u3002", en: "Check the tools linked to this workflow and your permission to use them." },
  skill_invalid: { zh: "\u6280\u80fd\u914d\u7f6e\u65e0\u6548\u3002\u8bf7\u68c0\u67e5\u6280\u80fd\u5185\u5bb9\u548c\u5de5\u4f5c\u6d41\u6b65\u9aa4\u540e\u91cd\u65b0\u53d1\u5e03\u3002", en: "Check the Skill configuration and workflow steps, then publish again." },
}

export function skillSelectionError(code: string | null, locale: 'zh' | 'en') {
  return code && Object.hasOwn(messages, code) ? messages[code][locale] : undefined
}

export function desktopSkillError(error: unknown, locale: 'zh' | 'en') {
  const text = error instanceof Error ? error.message : String(error)
  if (text.includes('skill_unavailable') || text.includes('selected Skill is unavailable in this immutable Runtime Profile')) {
    return messages.skill_unavailable[locale]
  }
}
