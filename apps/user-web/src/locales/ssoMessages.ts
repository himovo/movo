export const ssoMessages = {
  'login.sso.divider': { zh: '或使用企业单点登录', en: 'Or sign in with enterprise SSO' },
  'login.sso.continue_with': { zh: '使用 {name} 登录', en: 'Continue with {name}' },
  'login.sso.redirecting': { zh: '正在跳转企业认证...', en: 'Redirecting to SSO...' },
  'login.sso.silent_signing_in': { zh: '正在通过企业身份自动登录 MOVO...', en: 'Signing in automatically via enterprise SSO...' },
  'login.sso.password_disabled': {
    zh: '管理员已关闭账号密码登录，请使用上方企业身份登录。',
    en: 'Password sign-in is disabled by your administrator. Use enterprise SSO above.',
  },
  'login.sso.ldap_username': { zh: '域账号 / 员工用户名', en: 'Directory Username' },
  'login.sso.ldap_password': { zh: '域登录密码', en: 'Directory Password' },
  'login.sso.ldap_submit': { zh: '验证并登录', en: 'Sign In' },
  'login.sso.failed': { zh: '单点登录失败，请重试或联系管理员', en: 'Single sign-on failed. Please try again or contact your administrator.' },
} as const
