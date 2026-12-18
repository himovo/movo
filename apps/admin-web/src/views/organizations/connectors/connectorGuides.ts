export interface GuideScopeGroup {
  labelKey: string;
  codes: string[];
}

export interface GuideStepSpec {
  titleKey: string;
  itemKeys?: string[];
  scopes?: GuideScopeGroup[];
}

export interface ProviderGuideSpec {
  titleKey: string;
  introKey: string;
  consoleUrl?: string;
  consoleLabelKey?: string;
  steps: GuideStepSpec[];
}

export const BUILTIN_CONNECTOR_GUIDES: Record<string, ProviderGuideSpec> = {
  feishu: {
    titleKey: 'connectors.guide.title',
    introKey: 'connectors.guide.intro',
    consoleUrl: 'https://open.feishu.cn/app',
    consoleLabelKey: 'connectors.guide.openFeishuConsole',
    steps: [
      {
        titleKey: 'connectors.guide.step1Title',
        itemKeys: [
          'connectors.guide.step1Item1',
          'connectors.guide.step1Item2',
          'connectors.guide.step1Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.step2Title',
        scopes: [
          {
            labelKey: 'connectors.guide.scopeSso',
            codes: [
              'contact:user.phone:readonly',
              'contact:user.email:readonly',
              'contact:user.employee_id:readonly',
            ],
          },
          {
            labelKey: 'connectors.guide.scopeDirectory',
            codes: ['contact:contact:readonly_as_app'],
          },
          {
            labelKey: 'connectors.guide.scopeBot',
            codes: [
              'im:message',
              'im:message.p2p_msg:readonly',
              'im:message.group_at_msg:readonly',
              'cardkit:card:write',
              'im:resource:upload',
            ],
          },
        ],
      },
      {
        titleKey: 'connectors.guide.step3Title',
        itemKeys: ['connectors.guide.step3Item1', 'connectors.guide.step3Item2'],
      },
      {
        titleKey: 'connectors.guide.step4Title',
        itemKeys: [
          'connectors.guide.step4Item1',
          'connectors.guide.step4Item2',
          'connectors.guide.step4Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.step5Title',
        itemKeys: ['connectors.guide.step5Item1', 'connectors.guide.step5Item2'],
      },
    ],
  },
  dingtalk: {
    titleKey: 'connectors.guide.dingtalk.title',
    introKey: 'connectors.guide.dingtalk.intro',
    consoleUrl: 'https://open-dev.dingtalk.com',
    consoleLabelKey: 'connectors.guide.openDingTalkConsole',
    steps: [
      {
        titleKey: 'connectors.guide.dingtalk.step1Title',
        itemKeys: [
          'connectors.guide.dingtalk.step1Item1',
          'connectors.guide.dingtalk.step1Item2',
          'connectors.guide.dingtalk.step1Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.dingtalk.step2Title',
        scopes: [
          {
            labelKey: 'connectors.guide.dingtalk.scopeSso',
            codes: ['Contact.User.Read', 'Contact.User.mobile', 'qyapi_get_member'],
          },
          {
            labelKey: 'connectors.guide.dingtalk.scopeDirectory',
            codes: [
              'qyapi_get_department_list',
              'qyapi_get_department_member',
              'qyapi_get_member',
              'Field.User.Mobile (Enterprise)',
            ],
          },
          {
            labelKey: 'connectors.guide.dingtalk.scopeBot',
            codes: [
              'qyapi_robot_sendmsg',
              'Card.Instance.Write',
              'Card.Streaming.Write',
            ],
          },
        ],
      },
      {
        titleKey: 'connectors.guide.dingtalk.step3Title',
        itemKeys: [
          'connectors.guide.dingtalk.step3Item1',
          'connectors.guide.dingtalk.step3Item2',
        ],
      },
      {
        titleKey: 'connectors.guide.dingtalk.step4Title',
        itemKeys: [
          'connectors.guide.dingtalk.step4Item1',
          'connectors.guide.dingtalk.step4Item2',
          'connectors.guide.dingtalk.step4Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.dingtalk.step5Title',
        itemKeys: [
          'connectors.guide.dingtalk.step5Item1',
          'connectors.guide.dingtalk.step5Item2',
        ],
      },
    ],
  },
  wecom: {
    titleKey: 'connectors.guide.wecom.title',
    introKey: 'connectors.guide.wecom.intro',
    consoleUrl: 'https://work.weixin.qq.com/wework_admin/frame',
    consoleLabelKey: 'connectors.guide.openWeComConsole',
    steps: [
      {
        titleKey: 'connectors.guide.wecom.step1Title',
        itemKeys: [
          'connectors.guide.wecom.step1Item1',
          'connectors.guide.wecom.step1Item2',
          'connectors.guide.wecom.step1Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.wecom.step2Title',
        scopes: [
          {
            labelKey: 'connectors.guide.wecom.scopeSso',
            codes: ['Web OAuth2 Domain', 'WeCom Web Login Callback Domain'],
          },
          {
            labelKey: 'connectors.guide.wecom.scopeDirectory',
            codes: ['App Visibility Scope', 'Enterprise Trusted IP'],
          },
          {
            labelKey: 'connectors.guide.wecom.scopeBot',
            codes: ['Intelligent Bot -> API Mode -> Long Connection (Bot ID + Secret)'],
          },
        ],
      },
      {
        titleKey: 'connectors.guide.wecom.step3Title',
        itemKeys: [
          'connectors.guide.wecom.step3Item1',
          'connectors.guide.wecom.step3Item2',
        ],
      },
      {
        titleKey: 'connectors.guide.wecom.step4Title',
        itemKeys: [
          'connectors.guide.wecom.step4Item1',
          'connectors.guide.wecom.step4Item2',
          'connectors.guide.wecom.step4Item3',
        ],
      },
      {
        titleKey: 'connectors.guide.wecom.step5Title',
        itemKeys: [
          'connectors.guide.wecom.step5Item1',
          'connectors.guide.wecom.step5Item2',
        ],
      },
    ],
  },
};
