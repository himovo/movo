"""Serialize conversation turns with authenticated out-of-band executions."""


def available(timestamp):
    return {'$or': [{'external_execution_lease': {'$exists': False}},
                    {'external_execution_lease_until': {'$lte': timestamp}}]}
