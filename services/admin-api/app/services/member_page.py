"""Keep legacy list responses for clients that omit the page parameter."""
import re


def literal_search(value):
    return {"$regex": re.escape(value.strip()), "$options": "i"}


async def members(collection, query, page, size):
    cursor = collection.find(query).sort([("updated_at", -1), ("_id", -1)])
    if page is None:
        return await cursor.to_list(length=5000), None
    total = await collection.count_documents(query)
    return await cursor.skip((page-1)*size).limit(size).to_list(length=size), total
