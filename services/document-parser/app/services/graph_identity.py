"""Consolidate explicit unambiguous aliases within a document extraction."""

from collections import defaultdict


def consolidate_aliases(entities, relations, normalize):
    owners = defaultdict(set)
    for identity, entry in entities.items():
        for alias in entry["aliases"]:
            owners[(entry["kind"], normalize(alias))].add(identity)
    redirects = {}
    for identity in entities:
        choices = owners.get(identity, set()) - {identity}
        if len(choices) == 1:
            target = next(iter(choices))
            # Reciprocal aliases retain the first source-attested name.
            if identity in owners.get(target, set()) and list(entities).index(identity) < list(entities).index(target):
                continue
            redirects[identity] = target

    def root(identity):
        visited = set()
        while identity in redirects and identity not in visited:
            visited.add(identity)
            identity = redirects[identity]
        return identity if identity not in visited else min(visited)

    merged = {}
    for identity, entry in entities.items():
        target = root(identity)
        if target not in merged:
            canonical = entities[target]
            merged[target] = {**canonical, "aliases": list(canonical["aliases"]),
                              "chunkIds": set(canonical["chunkIds"]),
                              "attributes": {k: set(v) for k, v in canonical["attributes"].items()}}
        dst = merged[target]
        dst["chunkIds"].update(entry["chunkIds"])
        dst["aliases"] = list(dict.fromkeys([*dst["aliases"], *entry["aliases"],
                                            *([entry["name"]] if target != identity else [])]))
        for claim, chunks in entry["attributes"].items():
            dst["attributes"].setdefault(claim, set()).update(chunks)
    for relation in relations:
        relation["source"] = root(relation["source"])
        relation["target"] = root(relation["target"])
    return merged, [item for item in relations if item["source"] != item["target"]]
