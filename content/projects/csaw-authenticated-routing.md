---
title: CSAW Authenticated Routing Infrastructure
date: 2026-12-07
---

# Network authentication edge

This document records the work that took the Authelia and Envoy authorization proof of concept from a single-host demo through separated production containers and into the CSAW Terraform stack. It is a project narrative, not an operations guide.

---

## 1. What the problem was

Before this work, player traffic reached challenges in ways that did not give a single place to enforce identity and team-scoped access on the way in. Some paths used a private VPN-style tunnel. Others used a challenge-facing load balancer. Neither model fit an event where many challenges are spun up on demand, each instance gets its own public name, and only the owning team (or everyone, for shared services) should reach the backend.

Instanced challenges made the gap concrete. Terraform can describe a challenge image and ports, but it cannot know ahead of time which team launched which instance or what hostname players should use for that instance. Something outside static infrastructure has to mint names, record which backend address they map to, and tie each name to a team grant.

The proof of concept under `authelia/envoy` showed that the flow could work on one machine: a reverse proxy in front of an identity portal, an authorization service that applied fine-grained rules, a management process that published proxy configuration from a policy store, and a stand-in application for testing. Configuration reached the proxy through files on a shared volume. That stack validated authenticate-then-authorize-then-forward for browser traffic and proved that routes and rules could change without rebuilding the proxy image. It was development-shaped—one Compose project, a local database, operator scripts—not an edge that could sit on the public internet for a finals-scale event.

The problem to solve in production was therefore twofold: preserve the behavior the POC demonstrated, and reshape it into isolated services, durable storage, private networking, and hooks into the existing launch and stop orchestration so instanced challenges could be reached safely over HTTPS and raw TCP without falling back to VPN for every player.

---

## 2. What the threat model was trying to solve

The design assumes players and the open internet are hostile, that some authenticated users will attempt to reach challenges they were not granted, and that a challenge container might be compromised after a legitimate team connects. It also assumes operators and the cloud control plane are trusted to configure the system correctly.

The edge must treat any identity hint from the client as untrusted. For browser challenges, identity comes from the portal after a real login. For TCP-style access, identity is bound to a client certificate issued under event policy, not to usernames typed into a form. Authorization decisions use team membership (or a deliberate shared grant), not display names that exist only for scoreboards, status APIs, and log correlation.

Certificate signing authority is split from termination at the proxy. The proxy needs server credentials and the public half of the trust chain for clients; it must not hold the key that mints new client certificates. Bootstrap material placed on shared file storage is intentionally free of long-lived secrets; sensitive values live in the secret store and are injected only into tasks that require them.

Denials are intentionally uninformative to callers probing the edge: unknown hosts and forbidden access should not be distinguishable in a way that confirms whether a challenge exists. Rate limiting and authorization are fail-closed—if a dependency cannot answer, traffic is not silently passed through.

A deliberate scope choice applies to already-open connections: when grants change or a user logs out, new requests are evaluated again, but existing streams were not forcibly torn down. A more aggressive revocation path was explored with custom proxy extensions and then archived; production stays on the supported proxy package only. Residual risk from long-lived streams is accepted in exchange for operability and a smaller custom security surface.

---

## 3. What the architecture for the solution was

The solution is a single public edge in front of challenge backends. Players resolve names under the event domain. Traffic hits a network load balancer, then an edge proxy cluster. For HTTPS, the proxy engages the identity portal, then the authorization service, and only then forwards to the private IP of the running instance. For TCP, the proxy terminates mutual TLS, applies precompiled access policy derived from team grants and directory membership, and forwards bytes to the same kind of private backend.

Dynamic behavior is driven by launch and stop orchestration. When an instance becomes ready, workflows mint a client-facing hostname, know the upstream address and port, and enqueue intent to add a route and attach the correct team grant (or a shared grant). When an instance is torn down, corresponding delete intent is enqueued. A management service consumes that queue, persists routes and rules in a shared policy database, reads team membership from the scoreboard directory on a schedule, and pushes updated listener and routing configuration to the proxy through an internal control-plane channel rather than by editing static files by hand.

Team membership and per-route grants stay separate on purpose. The directory answers who belongs to which team. The policy database answers which team may use which route. The management layer joins those views when building what the proxy enforces. Browser and TCP paths share the grant model but use different identity mechanisms at the edge.

Challenges in the Terraform catalog can still be marked for the legacy private path or for the new edge path, so migration does not require flipping every challenge at once.

```mermaid
flowchart LR
  player[Player] --> edge[Edge proxy]
  edge --> portal[Identity portal]
  edge --> authz[Authorization]
  edge --> chal[Challenge backend]
  launch[Instance orchestration] --> queue[Control queue]
  queue --> mgmt[Management service]
  directory[Team directory] --> mgmt
  store[Policy database] --> mgmt
  mgmt --> edge
```

---

## 4. What all the different parts are

### Proof of concept

The POC packaged five cooperating containers plus a sample backend: management (database changes and configuration publication), the proxy (TLS and forwarding), the portal (authentication), authorization (per-request allow/deny against stored rules), and a test application. A local SQLite database held routes and rules; operator Python scripts added routes, granted or denied teams and users, and reconciled state. Management validated configuration with the same proxy binary, then atomically published watched files so the proxy could pick up new clusters and routes without a custom build. Documentation in that tree covers LDAP group authorization for TCP, Postgres portability, control-plane message shapes, EFS seeding for production-like bootstrap, and security review gates—the POC was always intended as the specification source for a later split deployment.

### Production container split

Each concern became its own image and ECS task:

- **Edge proxy** — Standard proxy image plus a thin entrypoint so listener certificates materialize inside the task from injected secrets, while bootstrap YAML on shared storage remains secret-free.
- **Identity portal** — Upstream Authelia wrapped with a renderer so domain, database connection, directory integration, and mail notifier settings come from environment and secrets at startup rather than from committed config.
- **Authorization** — Request-time enforcement for browser traffic, persistence of rules, and an operator-facing emergency ban path that feeds back into proxy policy rebuilds.
- **Management (xDS)** — Evolved from the Python file publisher to a Go service that consumes the control queue, uses Postgres for routes and rules, refreshes LDAP-derived team principals, and serves dynamic configuration to the proxy.
- **Rate limiting** — Dedicated service and dedicated Redis, independent of portal session storage.
- **mTLS issuer** — Separate task that signs short-lived client certificates for TCP access; trust anchor distribution to the proxy is distinct from issuer signing material.
- **CTFd LDAP** — Existing directory service for teams and groups, used read-only over TLS by the portal and by membership expansion for TCP policy.
- **Auth Postgres** — Private Aurora cluster backing portal storage (where applicable) and authorization data; a one-time in-VPC bootstrap job creates the authorization database and roles because the cluster is not reachable from operator laptops and Aurora provisions only one initial database name in Terraform.
- **Authelia session Redis** — Elasticache cluster scoped to portal sessions only.

Supporting images and jobs (database bootstrap, ECR push scripts, entrypoints) live alongside the POC sources and were wired into CI-style push and redeploy workflows described in the project README, not duplicated here.

### Terraform integration

The auth gateway slice was added as a foundation block in the root module:

- **`envoy_edge`** — Public load balancer, security groups, and optional Cloudflare DNS for the wildcard challenge namespace and the dedicated portal hostname.
- **`auth_gateway`** — ECS services for proxy, portal, authorization, management, rate limit, and issuer; IAM; Secrets Manager references; EFS for bootstrap and related loader paths; attachment to load balancer target groups when explicitly enabled.
- **`auth_postgres`**, **`envoy_ratelimit`**, **`authelia_session_redis`** — Data layers instantiated without reverse dependencies on gateway security groups, so Terraform can apply in a consistent order.
- **Root wiring in `main.tf`** — Security group rules that connect gateway tasks to Postgres, both Redis clusters, CTFd LDAP, challenge tasks, and other peers that would otherwise create module cycles if declared inside child modules alone. The control queue URL is built from account and workspace naming at the root so `auth_gateway` and step-function modules do not circularly depend on each other.
- **Orchestration** — Existing instancer workflows mint hostnames and emit flat JSON messages onto a FIFO queue; management reconciles those into store state and proxy config. Challenge metadata in `locals.tf` includes a `challenge_routing` field (`envoy` vs legacy wireguard) so authored challenges declare which player path they use.

Operational sequencing for first deploy (images, database bootstrap, TLS secrets, EFS seeding, LDAP readiness, staged NLB attach, then DNS) is documented in the Authelia/Envoy manual ops guide; this writeup does not repeat that checklist.

### Setup variables

Several values were added or made required without Terraform defaults so cutover and secrets handling stay explicit:

| Variable(s) | Role in making setup possible |
| --- | --- |
| `envoy_image`, `authelia_image`, `authz_image`, `management_xds_image`, `ratelimit_image` | Point ECS at organization-built images in ECR instead of public registries. |
| `attach_envoy_to_nlb`, `enable_envoy_nlb_listeners`, `enable_envoy_edge_dns` | Staged edge cutover: do not register empty proxy targets or publish DNS until the proxy is healthy. |
| `enable_ingress_publication`, `public_ingress_to_ctfd`, `public_ingress_to_chals` | Separate global ingress posture from edge-specific DNS and listeners. |
| `ctfd_ldap_port` and related LDAP variables | Wire portal and management to the scoreboard directory over TLS. |
| `authelia_smtp_*` | Configure outbound mail for the portal; password remains in Secrets Manager, not in tfvars. |
| `mtls_issuer_api_token` | Authenticates the issuer task; value is sensitive and not documented here. |
| `enable_auth_pg_setup_ops` | Enables temporary IAM and task definition for in-VPC Postgres bootstrap. |
| `enable_auth_gateway_ecs_exec` | Allows operator shell access to gateway tasks for debugging without widening service ports. |
| `admin_cidr` | Restricts administrative interfaces to the operator network. |
| `create_efs_loaders`, `efs_loader_key_name` | Optional EC2 helper to seed EFS bootstrap and LDAP TLS material, then disable. |

---

## 5. Nuances that came into play

**Split, not lift.** Shared Compose volumes, SQLite on disk, and file-watched xDS did not carry over wholesale. Production needed Postgres, queue-driven intent, ADS-style delivery to the proxy, separate Redis instances, and per-service security groups. The test backend was dropped; real challenges are upstream targets registered only after launch.

**Apply order mattered.** Attaching the load balancer or turning on DNS while no healthy proxy task existed was a known failure mode. The three edge flags deliberately have no implicit default in Terraform so an apply cannot silently expose a broken edge.

**Module graph cycles.** The gateway needs database endpoints and secrets ARNs; databases need to allow ingress from gateway security groups; step functions need the gateway task role while the gateway needs the queue URL. Pushing selected security rules and the queue URL construction to the root module was structural work, not polish.

**Two sources of truth.** Copying LDAP groups into the rules table or mirroring rules into LDAP would have created drift. Membership refresh uses bounded staleness; overly stale directory data is not treated as sufficient to authorize TCP paths.

**Identity vs audit fields.** Launch APIs carry team identifiers and human-readable user labels. Only team names (or the shared pseudo-group) become authorization subjects; user labels never become mTLS identities or rule keys.

**Secrets vs files.** Server TLS for the proxy is ephemeral inside the task. Issuer private material never shares an IAM policy with the proxy task. EFS holds bootstrap and LDAP server certificates suitable for loader workflows without placing signing keys next to world-readable mounts.

**Deferred active revocation.** Policy edits and ban events affect the next authorization check. Long-lived HTTP/2 streams and TCP sessions may continue until they end naturally. That tradeoff was documented in the POC plan revision and kept for production to avoid maintaining a custom proxy fork.

**Per-challenge routing mode.** Not every challenge moved to the edge at once; wireguard-marked entries remain valid during migration.

**Fail closed everywhere it hurt.** Authorization errors, rate limit service outages, and validation failures on staged proxy config block forwarding rather than defaulting to open. Admin authentication failures on ban APIs return generic not-found style responses to avoid leaking whether an endpoint exists.

**LDAP and TCP policy compilation.** TCP listeners receive RBAC derived offline from directory membership plus stored group rules so the data plane does not perform live directory queries per connection. When membership or rules change, management bumps a reconciled version and republishes; switching an already-running proxy to dynamic listener delivery required a controlled restart in early rollout, called out in LDAP authorization design notes.

**WAF and legacy ALB paths.** Challenge ALB rate limiting and instanced Envoy edge traffic are intentionally separate enforcement surfaces; instanced player traffic for the new path does not depend on re-enabling the old challenge ALB or WireGuard module for ordinary play.