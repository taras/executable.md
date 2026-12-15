# Saturday market order

Mara packed two blue mugs for the morning pickup.

## Payment

```sh exec silent
printf ready > at-root
while [ ! -f release-root ]; do sleep 0.05; done
```

<Checkout />

```sh exec silent
printf ready > at-receipt
while [ ! -f release-receipt ]; do sleep 0.05; done
```

The customer will bring the blue order slip.

## Pickup

<PickupWindow />

```sh exec silent
printf ready > at-confirmation
while [ ! -f release-confirmation ]; do sleep 0.05; done
```

Keep this note with the parcel.
