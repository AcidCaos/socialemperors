"""Initial schema for Social Empires HTML5 API.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-30
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("username", sa.String(48), nullable=False, unique=True),
        sa.Column("email", sa.String(120), nullable=True, unique=True),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("is_admin", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("disabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("trophies", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "villages",
        sa.Column("user_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, server_default="My Empire"),
        sa.Column("level", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("xp", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("gold", sa.Integer(), nullable=False, server_default="500"),
        sa.Column("wood", sa.Integer(), nullable=False, server_default="300"),
        sa.Column("stone", sa.Integer(), nullable=False, server_default="200"),
        sa.Column("food", sa.Integer(), nullable=False, server_default="200"),
        sa.Column("cash", sa.Integer(), nullable=False, server_default="20"),
        sa.Column("expansions", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("items_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("completed_missions_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "friendships",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("requester_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("addressee_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("requester_id", "addressee_id", name="uq_friendship_pair"),
    )
    op.create_table(
        "attacks",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("attacker_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("defender_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("victory", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("attacker_power", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("defender_power", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loot_gold", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loot_xp", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("summary_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "alliances",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(64), nullable=False, unique=True),
        sa.Column("tag", sa.String(8), nullable=False, unique=True),
        sa.Column("description", sa.String(280), nullable=False, server_default=""),
        sa.Column("leader_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "alliance_members",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("alliance_id", sa.String(64), sa.ForeignKey("alliances.id", ondelete="CASCADE")),
        sa.Column("user_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("role", sa.String(20), nullable=False, server_default="member"),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("alliance_id", "user_id", name="uq_alliance_member"),
    )
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("channel", sa.String(64), nullable=False, server_default="global"),
        sa.Column("sender_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("sender_name", sa.String(48), nullable=False),
        sa.Column("recipient_id", sa.String(64), nullable=True),
        sa.Column("body", sa.String(500), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "gifts",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("sender_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("recipient_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("resource_type", sa.String(12), nullable=False, server_default="gold"),
        sa.Column("amount", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("claimed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "notifications",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.String(64), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(32), nullable=False, server_default="info"),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("body", sa.String(300), nullable=False, server_default=""),
        sa.Column("read", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    for table in (
        "notifications",
        "gifts",
        "chat_messages",
        "alliance_members",
        "alliances",
        "attacks",
        "friendships",
        "villages",
        "users",
    ):
        op.drop_table(table)
