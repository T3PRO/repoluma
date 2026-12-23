import enum
from typing import Annotated, List, Optional

from sqlalchemy import Column, ForeignKey, String, Table, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.mixins import Timestamped

intpk = Annotated[int, mapped_column(primary_key=True)]
str100 = Annotated[str, mapped_column(String(100))]


class Status(enum.Enum):
    active = "active"
    blocked = "blocked"


user_roles = Table(
    "user_roles",
    Base.metadata,
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("role_id", ForeignKey("roles.id"), primary_key=True),
)


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[intpk]
    name: Mapped[str100] = mapped_column(unique=True)
    users: Mapped[List["User"]] = relationship(secondary=user_roles, back_populates="roles")


class User(Timestamped, Base):
    """People who sign in."""

    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("email", name="uq_users_email"), {"comment": "Accounts"})

    id: Mapped[intpk]
    email: Mapped[str] = mapped_column(String(320))
    nickname: Mapped[Optional[str100]]
    status: Mapped[Status] = mapped_column(default=Status.active)
    roles: Mapped[List[Role]] = relationship(secondary=user_roles, back_populates="users")
    addresses: Mapped[List["Address"]] = relationship(back_populates="user")
