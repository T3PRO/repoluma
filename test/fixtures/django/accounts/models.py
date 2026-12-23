"""Accounts: users and teams."""
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils.translation import gettext_lazy as _


class TimeStamped(models.Model):
    """Adds created and updated times."""
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class User(AbstractUser):
    phone = models.CharField(_("phone"), max_length=20, blank=True)
    team = models.ForeignKey("accounts.Team", null=True, blank=True, on_delete=models.SET_NULL, related_name="members")

    @property
    def display(self):
        return self.get_full_name() or self.username


class Team(TimeStamped):
    name = models.CharField(max_length=80, unique=True)
    lead = models.OneToOneField(
        "User",
        on_delete=models.PROTECT,
        related_name="leads",
        null=True,
    )

    def __str__(self):
        return self.name
