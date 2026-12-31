"""Common HTTP and database helpers for the API routers."""

import sqlite3
from typing import Annotated

from fastapi import Depends, HTTPException

from ..database import get_db, record

DB = Annotated[sqlite3.Connection, Depends(get_db)]


def require(conn, table: str, item_id: str) -> dict:
    row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (item_id,)).fetchone()
    if row is None:
        raise HTTPException(404, f"{table} 中找不到该记录")
    return record(row)


def check_links(conn, course_id: str, data: dict) -> None:
    start, end = data.get("source_start_page"), data.get("source_end_page")
    if start is not None and end is not None and start > end:
        raise HTTPException(422, "起始页不能大于结束页")
    for key, table in (("chapter_id", "chapters"), ("handout_id", "handouts"),
                       ("source_textbook_id", "textbooks")):
        if data.get(key) and require(conn, table, data[key])["course_id"] != course_id:
            raise HTTPException(422, f"{key} 不属于当前课程")


def remove(conn, table: str, item_id: str) -> dict:
    if not conn.execute(f"DELETE FROM {table} WHERE id=?", (item_id,)).rowcount:
        raise HTTPException(404, f"{table} 中找不到该记录")
    return {"deleted": True, "id": item_id}
