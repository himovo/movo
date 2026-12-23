export const ssoMessages = {
  'login.sso.choose': { zh: '\u8bf7\u9009\u62e9\u767b\u5f55\u65b9\u5f0f\u3002', en: 'Choose a sign-in method.' },
  'login.sso.loading': { zh: '\u6b63\u5728\u52a0\u8f7d\u767b\u5f55\u65b9\u5f0f\u2026', en: 'Loading sign-in options...' },
  'login.sso.none': { zh: '\u6682\u65e0\u53ef\u7528\u7684\u767b\u5f55\u65b9\u5f0f\uff0c\u8bf7\u8054\u7cfb\u7ba1\u7406\u5458\u3002', en: 'No sign-in methods are available. Contact your administrator.' },
  'login.sso.retry_policy': { zh: '\u65e0\u6cd5\u52a0\u8f7d\u767b\u5f55\u65b9\u5f0f\uff0c\u70b9\u51fb\u91cd\u8bd5', en: 'Could not load sign-in options. Click to retry.' },
  'login.sso.retry_auto': { zh: '\u91cd\u8bd5\u4f01\u4e1a\u767b\u5f55', en: 'Retry enterprise sign-in' },
  'login.sso.divider': { zh: '或使用企业单点登录', en: 'Or sign in with enterprise SSO' },
  'login.sso.continue_with': { zh: '使用 {name} 登录', en: 'Continue with {name}' },
  'login.sso.redirecting': { zh: '正在跳转企业认证...', en: 'Redirecting to SSO...' },
  'login.sso.silent_signing_in': { zh: '正在通过企业身份自动登录 MOVO...', en: 'Signing in automatically via enterprise SSO...' },
  'login.sso.password_disabled': {
    zh: '\u7ba1\u7406\u5458\u5df2\u5173\u95ed\u8d26\u53f7\u5bc6\u7801\u767b\u5f55\u3002',
    en: 'Password sign-in is disabled by your administrator.',
  },
  'login.sso.ldap_username': { zh: '域账号 / 员工用户名', en: 'Directory Username' },
  'login.sso.ldap_password': { zh: '域登录密码', en: 'Directory Password' },
  'login.sso.ldap_submit': { zh: '验证并登录', en: 'Sign In' },
  'login.sso.failed': { zh: '单点登录失败，请重试或联系管理员', en: 'Single sign-on failed. Please try again or contact your administrator.' },
} as const
