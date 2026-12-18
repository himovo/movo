"""Describe installation permissions using the same execution rules as the runtime."""

from .execution_requirements import package_uses_execution
from .prewarm import DEPENDENCY_FILES


def operation_resource(package, scope):
    permissions = set((*package.declared_tools, *package.referenced_tools))
    dependencies = any(item.get('path') in DEPENDENCY_FILES for item in package.files)
    if dependencies: permissions.add('runtime.dependencies')
    if package_uses_execution(files=package.files, tools=tuple(permissions), requires_environment=dependencies,
            declared_requirement=str(package.metadata.get('requires-execution') or '').lower() in {'true', 'yes', '1'}):
        permissions.add('runtime.execution')
    return {'id': package.name, 'name': package.display_name, 'version': package.version,
            'digest': package.archive_digest, 'scope': scope, 'size': len(package.archive_bytes),
            'permissions': sorted(permissions)}
