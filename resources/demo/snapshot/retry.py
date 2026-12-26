"""Small offline fixture. A request can succeed before its response is lost."""

def send(task, post):
    ids = iter(("A17", "B29"))
    new_id = lambda: next(ids)
    for attempt in range(2):
        key = new_id()
        try:
            return post(task, key)
        except TimeoutError:
            if attempt:
                raise
