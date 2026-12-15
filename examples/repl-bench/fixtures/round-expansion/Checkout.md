# Checkout receipt M-42

Two blue mugs at $10.00 each.

```sh exec silent
printf ready > at-checkout
while [ ! -f release-checkout ]; do sleep 0.05; done
```

<Totals />

```sh exec silent
printf ready > at-total
while [ ! -f release-total ]; do sleep 0.05; done
```

Charge the customer the order total.

<Output>Receipt M-42 · Paid $21.60 for two mugs.</Output>
