export const codeRuntimeErrorMessages = {
  attachments: {
    zh: '\u9644\u4ef6\u53d1\u9001\u5931\u8d25\u3002\u6bcf\u6b21\u6700\u591a 20 \u4e2a\u6587\u4ef6\uff0c\u603b\u5927\u5c0f\u4e0d\u8d85\u8fc7 50 MB\u3002\u8bf7\u68c0\u67e5\u6587\u4ef6\u540e\u91cd\u8bd5\uff0c\u8f93\u5165\u5185\u5bb9\u5df2\u4fdd\u7559\u3002',
    en: 'Could not send attachments. Use at most 20 files totaling 50 MB. Check the files and retry; your draft has been preserved.',
  },

  permissions: {
    zh: '自定义权限配置无效。请打开 config.toml 检查三个设置项，保存后重试。',
    en: 'Invalid custom permissions. Open config.toml, check the three settings, save, and retry.',
  },
  restoring: {
    zh: '此会话正在恢复中，请稍后重试。若问题持续，请重启桌面端。',
    en: 'This task is already being restored. Retry shortly; restart the desktop app if it persists.',
  },
  otherDevice: {
    zh: '此项目会话绑定在另一台桌面设备。历史记录可查看，但请回到原设备继续执行。',
    en: 'This project task is bound to another desktop device. History remains readable; continue on the original device.',
  },
  missingFolder: {
    zh: '原项目目录已丢失或不可访问。历史记录仍可查看；请恢复原目录后重试。',
    en: 'The original project folder is missing or unavailable. History remains readable; restore the folder and retry.',
  },
  incompleteHistory: {
    zh: '暂时无法接续这段对话。请确认上一轮已结束后重试，原记录和草稿已保留。',
    en: 'Could not continue this conversation. Check that the last turn has finished and retry. Your history and draft are preserved.',
  },
  incompatibleProfile: {
    zh: '执行环境配置已更新，请重新发送。原记录和草稿已保留。',
    en: 'The execution settings changed. Retry sending your message. Your history and draft are preserved.',
  },
  runtimeUnavailable: {
    zh: '本地 DSH Runtime 当前不可用。历史记录仍可查看，请恢复桌面 Runtime 后重试。',
    en: 'The local DSH Runtime is unavailable. History remains readable; restore the desktop Runtime and retry.',
  },
  taskUnavailable: {
    zh: '本地 Code 会话暂时不可用。',
    en: 'The local Code task is unavailable.',
  },
} as const
