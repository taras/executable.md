# Order totals

Merchandise subtotal: $20.00

```sh exec silent
printf ready > at-totals
while [ ! -f release-totals ]; do sleep 0.05; done
```

<CalculateTax />

```sh exec silent
printf ready > at-tax
while [ ! -f release-tax ]; do sleep 0.05; done
```

Add the sales tax to the merchandise subtotal.

<Output>Order total: $21.60</Output>
