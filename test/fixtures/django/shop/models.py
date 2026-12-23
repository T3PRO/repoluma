from decimal import Decimal

from django.conf import settings
from django.db import models

from accounts.models import TimeStamped

STATUS_CHOICES = [
    ("draft", "Draft"),
    ("paid", "Paid"),
    ("shipped", "Shipped"),
]


class Category(models.Model):
    name = models.CharField(max_length=100)
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")

    class Meta:
        verbose_name_plural = "categories"
        ordering = ["name"]


class Product(TimeStamped):
    class Kind(models.TextChoices):
        PHYSICAL = "physical", "Physical"
        DIGITAL = "digital", "Digital"

    sku = models.CharField(max_length=32, unique=True, db_index=True)
    title = models.CharField(max_length=200)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.PHYSICAL)
    price = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal("0.00"))
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="products")
    tags = models.ManyToManyField("Tag", blank=True)
    data = models.JSONField(default=dict, blank=True)

    objects = models.Manager()

    class Meta:
        db_table = "shop_products"
        indexes = [models.Index(fields=["title"], name="title_idx")]
        constraints = [models.UniqueConstraint(fields=["sku", "kind"], name="sku_kind_unique")]


class Tag(models.Model):
    label = models.SlugField(unique=True)


class Order(TimeStamped):
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="orders")
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="draft")
    items = models.ManyToManyField(Product, through="OrderItem")
    note = models.TextField(blank=True, help_text="Shown on the invoice")
    total = models.DecimalField(max_digits=12, decimal_places=2)

    class Meta:
        unique_together = [("customer", "created")]


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE)
    product = models.ForeignKey(Product, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField(default=1)


class DigitalOrder(Order):
    download_url = models.URLField()


class PaidOrder(Order):
    class Meta:
        proxy = True
