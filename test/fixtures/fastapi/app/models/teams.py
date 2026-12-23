from typing import Optional

from sqlmodel import Field, Relationship, SQLModel


class TeamBase(SQLModel):
    name: str = Field(index=True, max_length=80)
    headquarters: Optional[str] = None


class Team(TeamBase, table=True):
    __tablename__ = "teams"

    id: Optional[int] = Field(default=None, primary_key=True)
    heroes: list["Hero"] = Relationship(back_populates="team")


class Hero(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str
    team_id: int | None = Field(default=None, foreign_key="teams.id", ondelete="CASCADE")
    team: Optional[Team] = Relationship(back_populates="heroes")


class TeamCreate(TeamBase):
    pass
