import { desktopAutomationEn } from './en'
import { desktopAutomationZh } from './zh'

type AutomationLocaleKey = keyof typeof desktopAutomationEn

export const desktopAutomationMessages = Object.fromEntries(
  (Object.keys(desktopAutomationEn) as AutomationLocaleKey[]).map((key) => [
    key,
    {
      zh: desktopAutomationZh[key],
      en: desktopAutomationEn[key],
    },
  ]),
) as {
  [K in AutomationLocaleKey]: { zh: string; en: string }
}
