from sqlalchemy import Boolean, Column, ForeignKey, Integer, String
from sqlalchemy.orm import relationship

from app.db import Base


class Address(Base):
    __tablename__ = "addresses"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    line1 = Column("street", String(200))
    primary = Column(Boolean, default=False)
    user = relationship("User", back_populates="addresses")


class Employee(Base):
    __tablename__ = "employees"

    id = Column(Integer, primary_key=True)
    kind = Column(String(20))
    __mapper_args__ = {"polymorphic_on": kind, "polymorphic_identity": "employee"}


class Engineer(Employee):
    __tablename__ = "engineers"

    id = Column(Integer, ForeignKey("employees.id"), primary_key=True)
    language = Column(String(50))


class Manager(Employee):
    reports = Column(Integer)
