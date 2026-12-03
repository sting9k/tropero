# Which session has which tool

Printed from `packages/orchestrator/src/roles.ts`; a test fails when the two differ. `never`: a call by name is refused.

| Tool | agent | lead | manager | chief | The user can call it for the session | Its target must be |
| --- | --- | --- | --- | --- | --- | --- |
| `report_result` | always | never | never | never | no |  |
| `await_owner` | always | never | never | never | no |  |
| `notify_owner` | always | never | never | never | no |  |
| `attach_handoff` | always | never | never | never | no |  |
| `delegate_agent` | when delegates | always | never | never | yes |  |
| `list_agents` | when delegates or owns | always | never | never | yes |  |
| `reply_agent` | when delegates or owns | always | never | never | yes | own_agents |
| `steer_agent` | when delegates or owns | always | never | never | yes | own_agents |
| `interrupt_agent` | when delegates or owns | always | never | never | yes | own_agents |
| `resume_agent` | when delegates or owns | always | never | never | yes | own_results |
| `stop_agent` | when delegates or owns | always | never | never | yes | own_agents |
| `inspect_agent` | when delegates or owns | always | never | never | yes | own_agents |
| `read_agent_transcript` | when delegates or owns | always | never | never | yes | own_agents |
| `list_staff` | never | never | always | always | yes |  |
| `inspect_staff` | never | never | always | always | yes | direct_staff |
| `read_staff_transcript` | never | never | always | always | yes | direct_staff |
| `read_evidence` | always | always | always | always | yes |  |
| `message_staff` | never | never | always | always | no | direct_staff |
| `delegate_work` | never | never | when gives_work | never | yes |  |
| `integrate_branch` | never | never | when gives_work | never | yes | own_project |
| `stop_lead` | never | never | when gives_work | never | yes | own_project |
| `end_work` | never | never | when gives_work | never | yes | own_project |
| `submit_work` | never | when carries_work | never | never | no |  |
| `message_supervisor` | never | when supervised | when supervised | never | no |  |
| `ask_user` | never | never | always | always | no |  |
| `list_environment` | never | never | never | always | yes |  |
| `start_coordinator` | never | never | never | always | no |  |
| `prepare_repository` | never | never | never | always | no |  |
| `stop_hierarchy` | never | never | never | always | no | direct_staff |
| `list_peers` | never | when peers | when peers | never | yes |  |
| `message_peer` | never | when peers | when peers | never | no | peers |

- `delegates`: its definition lets it start agents, and it is not at the deepest level.
- `owns`: it has agents of its own.
- `supervised`: a session supervises it.
- `peers`: the peer channel is switched on.
- `gives_work`: its directory is in a Git repository.
- `carries_work`: a Manager gave it its work.
