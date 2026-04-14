import os
import sqlite3
from contextlib import contextmanager
from typing import Any, Iterator


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    connection = sqlite3.connect(os.getenv("DB_PATH", "app.db"))
    connection.row_factory = sqlite3.Row
    try:
        yield connection
    finally:
        connection.close()


def init_db() -> None:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL
            )
            """
        )
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS todos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                completed INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        connection.commit()


def create_user(username: str, password: str) -> bool:
    try:
        with get_connection() as connection:
            cursor = connection.cursor()
            cursor.execute(
                "INSERT INTO users (username, password) VALUES (?, ?)",
                (username, password),
            )
            connection.commit()
        return True
    except sqlite3.IntegrityError:
        return False


def get_user_by_username(username: str) -> dict[str, Any] | None:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT id, username, password FROM users WHERE username = ?",
            (username,),
        )
        row = cursor.fetchone()

    if row is None:
        return None

    return {"id": row["id"], "username": row["username"], "password": row["password"]}


def _row_to_todo(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "completed": bool(row["completed"]),
    }


def create_todo(title: str, description: str, completed: bool = False) -> dict[str, Any]:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "INSERT INTO todos (title, description, completed) VALUES (?, ?, ?)",
            (title, description, int(completed)),
        )
        todo_id = cursor.lastrowid
        connection.commit()

    created = get_todo_by_id(todo_id)
    if created is None:
        raise RuntimeError("Failed to read created todo")
    return created


def get_todo_by_id(todo_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT id, title, description, completed FROM todos WHERE id = ?",
            (todo_id,),
        )
        row = cursor.fetchone()

    if row is None:
        return None

    return _row_to_todo(row)


def list_todos() -> list[dict[str, Any]]:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute("SELECT id, title, description, completed FROM todos ORDER BY id")
        rows = cursor.fetchall()

    return [_row_to_todo(row) for row in rows]


def update_todo(
    todo_id: int,
    title: str,
    description: str,
    completed: bool,
) -> dict[str, Any] | None:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute(
            """
            UPDATE todos
            SET title = ?, description = ?, completed = ?
            WHERE id = ?
            """,
            (title, description, int(completed), todo_id),
        )
        connection.commit()

        if cursor.rowcount == 0:
            return None

    return get_todo_by_id(todo_id)


def delete_todo(todo_id: int) -> bool:
    with get_connection() as connection:
        cursor = connection.cursor()
        cursor.execute("DELETE FROM todos WHERE id = ?", (todo_id,))
        connection.commit()
        return cursor.rowcount > 0
