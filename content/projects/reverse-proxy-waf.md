---
title: Reverse proxy and WAF layout
date: 2025-12-01
---

A reference layout for terminating TLS at the edge, routing through a reverse proxy, and enforcing policy at a web application firewall before traffic reaches the app tier. The goal is predictable trust boundaries and room to add logging, rate limits, and inspection without rewriting application code.

## Topology

```mermaid {caption="Fig 1. Request path from client to application."}
flowchart LR
  client[client] --> proxy[reverse proxy]
  proxy --> waf[WAF]
  waf --> app[application]
```

## Design decisions

- **Single ingress.** One proxy pair keeps certificates and routing rules in one place.
- **WAF inline.** Policy runs on every request; bypass paths are explicit and rare.
- **Stateless app tier.** Session fixation and header hygiene stay at the edge where possible.

Infrastructure as code for the edge layer might look like:

```hcl
# terraform apply — illustrative only
resource "aws_lb" "edge" {
  name = "edge-proxy"
}
```

## Trust zones

```mermaid {caption="Fig 2. Simplified trust zones."}
flowchart TB
  subgraph public [Public]
    Internet((Internet))
  end
  subgraph dmz [DMZ]
    proxy[Proxy/WAF]
  end
  subgraph internal [Internal]
    app[App]
    data[(Data)]
  end
  Internet --> proxy --> app --> data
```

Legal, human, and process constraints belong in the same doc as the technical diagram: who can change WAF rules, how changes are reviewed, and what gets logged for compliance.