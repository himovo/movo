"""Presentation strings for unified knowledge retrieval."""

LABELS = {
    'zh': {'original': '原文', 'wiki': 'WIKI', 'graph': '知识图谱',
           'completed': '已检索', 'empty': '未命中', 'disabled': '未启用', 'timeout': '超时', 'failed': '暂不可用'},
    'en': {'original': 'Original documents', 'wiki': 'Wiki', 'graph': 'Knowledge graph',
           'completed': 'Retrieved', 'empty': 'No matches', 'disabled': 'Disabled', 'timeout': 'Timed out', 'failed': 'Unavailable'},
}


def branch_message(channel, status, count, language):
    labels = LABELS['zh' if language.startswith('zh') else 'en']
    return f"{labels[channel]} · {labels[status]} ({count})"
