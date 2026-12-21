"""Add category active/description metadata and category_embeddings pgvector table.

Revision ID: 0003_category_embeddings
Revises: 0002_chat_and_attachments
Create Date: 2026-12-21
"""

from __future__ import annotations

import os

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector

revision = "0003_category_embeddings"
down_revision = "0002_chat_and_attachments"
branch_labels = None
depends_on = None

EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "768"))


def upgrade() -> None:
    op.add_column("grievance_categories", sa.Column("description", sa.Text(), nullable=True))
    op.add_column(
        "grievance_categories",
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    op.create_table(
        "category_embeddings",
        sa.Column(
            "category_id",
            sa.String(16),
            sa.ForeignKey("grievance_categories.category_id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("embedding", Vector(EMBEDDING_DIM), nullable=False),
        sa.Column("embedding_model", sa.String(160), nullable=False),
        sa.Column("embedding_version", sa.String(32), nullable=False, server_default="v1"),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("content_for_embedding", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index(
        "ix_category_embeddings_hnsw",
        "category_embeddings",
        ["embedding"],
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )


def downgrade() -> None:
    op.drop_index("ix_category_embeddings_hnsw", table_name="category_embeddings")
    op.drop_table("category_embeddings")
    op.drop_column("grievance_categories", "is_active")
    op.drop_column("grievance_categories", "description")
