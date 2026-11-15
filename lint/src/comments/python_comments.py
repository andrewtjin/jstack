import ast
import io
import json
import sys
import tokenize


def line_comments(text, physical_lines):
    spans = []
    comment_only_lines = set()
    for token in tokenize.generate_tokens(io.StringIO(text).readline):
        if token.type != tokenize.COMMENT:
            continue
        row, column = token.start
        spans.append({"startLine": row, "endLine": token.end[0], "text": token.string, "kind": "line"})
        if physical_lines[row - 1][:column].strip() == "":
            comment_only_lines.add(row)
    return spans, comment_only_lines


def is_bare_string_statement(node):
    return (
        isinstance(node, ast.Expr)
        and isinstance(node.value, ast.Constant)
        and isinstance(node.value.value, str)
    )


def doc_comments(text):
    return [
        {"startLine": node.lineno, "endLine": node.end_lineno, "text": node.value.value, "kind": "doc"}
        for node in ast.walk(ast.parse(text))
        if is_bare_string_statement(node)
    ]


def comments_or_error(text):
    source = text.removeprefix("﻿")
    try:
        spans, comment_only_lines = line_comments(source, source.split("\n"))
        docs = doc_comments(source)
    except (SyntaxError, tokenize.TokenError, ValueError) as error:
        return {"error": str(error)}
    for doc in docs:
        comment_only_lines.update(range(doc["startLine"], doc["endLine"] + 1))
    return {"spans": spans + docs, "commentOnlyLines": sorted(comment_only_lines)}


sources = json.loads(sys.stdin.buffer.read())
json.dump([comments_or_error(text) for text in sources], sys.stdout)
