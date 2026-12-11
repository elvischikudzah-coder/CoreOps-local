# Plan — Organisational Units, Security Groups & Dynamic Access Control

Status: **assessment and plan — awaiting go-ahead.** Approach: extend Vantora' existing permission engine (it already works the Entra ID way: permissions come from group membership), not replace it.

## 1. What exists today (inspected)

| Brief requirement | Today | Gap |
|---|---|---|
| Central permission evaluation | `security/perms.rs`: one function computes every person's effective permissions (groups ∪ allow overrides − deny overrides, module gate, portal gate, Garage fence, Company Admin role). Used by every API endpoint, the menus, the mobile app (`/api/me`) | Return the **source** of each permission (which group / exception) |
| Deny by default, additive groups | Yes — nothing without a grant; groups are additive; departments grant nothing | — |
| Backend enforcement, 403, direct URLs | Every endpoint checks `require(feature, action)`; the web route guard only renders pages in the server-built menu | — |
| Dynamic menus / buttons | Menu built on the server from permissions; buttons check `useCan(feature, action)`; mobile tabs from the same permissions | A few screens still show actions and rely on the API refusing — audit them |
| Permission registry | `FEATURES` (≈45 features × actions view/create/edit/submit/approve/verify/manage) per portal and module | Rename to the brief's dotted names (`finance.expenses.approve`) as **labels**, keep stored keys stable; add missing granular actions (reject, export, delete) where a single action covers two today |
| Security groups | `groups` (tenant), members, permissions, portals; create / edit / delete; Roles & Groups UI; Module access (add a person to one module) | Group **type, status (active/inactive), owner, identifier, OU, updated_at**; duplicate group; bulk add; members-in-many-groups view; dependency check on delete; group audit tab |
| Individual exceptions | `user_overrides` allow / deny, audited | Show them as "exceptions" with reason, who and when |
| Organisational units | `departments` (flat) + head of department | **Hierarchy** (parent / child), activate / deactivate, managers, move users, tree view — departments become OUs (same table, add `parent_id`, `active`) |
| Subscription restrictions | `tenant_modules` (platform) + company switch | — |
| Tenant isolation | Tenant always from the session, never from the request | Add tests for group/OU endpoints |
| Session refresh | Permissions computed on **every request** from the database (no cached grants); `perm_version` tells browsers to refetch menus; live updates push the change | — |
| Audit | `audit_log` for every permission change | **Before / after values**; access-history view per user and per group |
| Super Admin | Separate operator console and accounts | — |

## 2. Plan

1. **OUs:** `departments.parent_id`, `active`, managers (`ou_managers`); tree page; move people; deactivate (blocked while it has active children).
2. **Groups:** `groups.type, status, owner_id, ou_id, updated_at, code`; duplicate; bulk add (multi-select and CSV of emails); inactive groups grant nothing (engine change + test).
3. **Registry:** one registry file exporting module → feature → action with dotted names and descriptions, served to the admin UI (no hard-coded lists in the frontend); split broad actions where needed (e.g. `approve` / `reject`, `view` / `export`).
4. **Access inspector:** `/api/admin/users/{id}/access` returns each effective permission with its sources (groups, exception) and what's unavailable and why (module off, portal not granted, role fence). Users page → "Access" tab; standalone inspector page.
5. **Audit:** `permission_history` (before / after JSON) for groups, memberships, exceptions, OUs; audit tabs.
6. **Tests:** group creation, bulk add, multiple groups, inheritance, removal → revocation, direct URL / API 403, tenant isolation, module restriction, menu visibility, same answer for web and mobile.

## 3. Decision needed

Keep **deny exceptions** (remove one module from one person even though their group has it)? The brief describes additive groups only; Vantora uses deny today for "Compliance Officers minus Add locations". Proposal: keep them, shown clearly as exceptions with a reason.
