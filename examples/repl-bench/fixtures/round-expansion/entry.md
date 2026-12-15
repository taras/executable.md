# Empty-cart review

Read the coder’s finding before releasing checkout.

<AgentProvider name="empty-cart" defaultAgent="coder">
  <Session name="coder">
    Investigate the empty-cart total.

    ```sh exec silent
    printf ready > at-session
    while [ ! -f release-session ]; do sleep 0.05; done
    ```

    <Prompt text="Read cart.md. Why does an empty cart produce NaN?" />

    End of the coder’s report.

    ```sh exec silent
    printf ready > returned
    while [ ! -f finish ]; do sleep 0.05; done
    ```
  </Session>
</AgentProvider>

File the finding with the checkout review.
