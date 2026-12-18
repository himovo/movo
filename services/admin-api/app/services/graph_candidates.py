"""Bounded graph candidate selection with one-hop search context."""


def select_candidates(driver, tenant: str, center: str, query: str, limit: int):
    budget = min(max(limit * 4, 200), 800)
    if center or query:
        selection = """MATCH (seed:KgEntity {tenant:$tenant})
            WHERE ($center <> '' AND seed.id = $center) OR
                ($center = '' AND (toLower(seed.name) CONTAINS toLower($query)
                 OR toLower(coalesce(seed.display_name, seed.name)) CONTAINS toLower($query)
                 OR any(alias IN coalesce(seed.alias_keys, []) WHERE alias CONTAINS $alias_query)))
            WITH seed ORDER BY coalesce(seed.display_name, seed.name), seed.id LIMIT $budget
            WITH collect(seed) AS seeds
            UNWIND seeds AS seed
            OPTIONAL MATCH (seed)<-[:SUBJECT|OBJECT]-(f:KgFact {tenant:$tenant})
                           -[:SUBJECT|OBJECT]->(neighbor:KgEntity {tenant:$tenant})
            WITH seeds, collect(DISTINCT seed) + collect(DISTINCT neighbor) AS candidates
            UNWIND candidates AS e
            WITH DISTINCT e, seeds WHERE e IS NOT NULL
            """
        suffix = "RETURN e.id AS id, e IN seeds AS matched ORDER BY matched DESC, id LIMIT $budget"
    else:
        selection = "MATCH (e:KgEntity {tenant:$tenant}) "
        suffix = "RETURN e.id AS id, false AS matched ORDER BY coalesce(e.display_name, e.name), id LIMIT $budget"
    params = {"tenant": tenant, "center": center, "query": query,
              "alias_query": "".join(query.casefold().split()), "budget": budget}
    rows, _, _ = driver.execute_query(selection + suffix, **params)
    counts, _, _ = driver.execute_query(selection + "RETURN count(e) AS total", **params)
    return rows, int(counts[0]["total"]) if counts else 0
