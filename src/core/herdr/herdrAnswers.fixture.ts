/**
 * Answers Herdr 0.9.5 gave to the calls `HerdrCli` makes, recorded from a
 * session of its own (`herdr --session accel-test`), keys and ids as Herdr
 * wrote them. Never typed from the schema: a field a test reads is a field
 * Herdr sent.
 */
export const WORKSPACE_LIST_ACCEL = `{"id":"cli:workspace:list","result":{"type":"workspace_list","workspaces":[{"active_tab_id":"w1:t1","agent_status":"unknown","focused":true,"label":"Accel","number":1,"pane_count":2,"tab_count":2,"workspace_id":"w1"}]}}`;

export const WORKSPACE_LIST_OTHER = `{"id":"cli:workspace:list","result":{"type":"workspace_list","workspaces":[{"active_tab_id":"w1:t1","agent_status":"unknown","focused":true,"label":"Notes","number":1,"pane_count":1,"tab_count":1,"workspace_id":"w1"}]}}`;

export const TAB_LIST_TWO = `{"id":"cli:tab:list","result":{"tabs":[{"agent_status":"unknown","focused":true,"label":"INA-4","number":1,"pane_count":1,"tab_id":"w1:t1","workspace_id":"w1"},{"agent_status":"unknown","focused":false,"label":"first","number":2,"pane_count":1,"tab_id":"w1:t2","workspace_id":"w1"}],"type":"tab_list"}}`;

/** The first pane reported by Accel, the second a bare shell: Herdr leaves `agent` out until a report. */
export const PANE_LIST_ONE_REPORTED = `{"id":"cli:pane:list","result":{"panes":[{"agent":"accel","agent_status":"working","cwd":"/home/antonio","focused":true,"foreground_cwd":"/home/antonio","pane_id":"w1:p1","revision":0,"scroll":{"max_offset_from_bottom":0,"offset_from_bottom":0,"viewport_rows":38},"tab_id":"w1:t1","terminal_id":"term_662ea7fba9f704","workspace_id":"w1"},{"agent_status":"unknown","cwd":"/home/antonio","focused":false,"foreground_cwd":"/home/antonio","pane_id":"w1:p2","revision":0,"scroll":{"max_offset_from_bottom":0,"offset_from_bottom":0,"viewport_rows":38},"tab_id":"w1:t2","terminal_id":"term_662ea723e50172","workspace_id":"w1"}],"type":"pane_list"}}`;

export const WORKSPACE_CREATED = `{"id":"cli:workspace:create","result":{"root_pane":{"agent_status":"unknown","cwd":"/home/antonio","focused":true,"foreground_cwd":"/home/antonio","pane_id":"w1:p1","revision":0,"scroll":{"max_offset_from_bottom":0,"offset_from_bottom":0,"viewport_rows":38},"tab_id":"w1:t1","terminal_id":"term_662ea714eefaa1","workspace_id":"w1"},"tab":{"agent_status":"unknown","focused":true,"label":"1","number":1,"pane_count":1,"tab_id":"w1:t1","workspace_id":"w1"},"type":"workspace_created","workspace":{"active_tab_id":"w1:t1","agent_status":"unknown","focused":true,"label":"Accel","number":1,"pane_count":1,"tab_count":1,"workspace_id":"w1"}}}`;

export const TAB_RENAMED = `{"id":"cli:tab:rename","result":{"tab":{"agent_status":"unknown","focused":true,"label":"INA-4","number":1,"pane_count":1,"tab_id":"w1:t1","workspace_id":"w1"},"type":"tab_info"}}`;

export const TAB_CREATED = `{"id":"cli:tab:create","result":{"root_pane":{"agent_status":"unknown","cwd":"/home/antonio","focused":false,"foreground_cwd":"/home/antonio","pane_id":"w1:p2","revision":0,"scroll":{"max_offset_from_bottom":0,"offset_from_bottom":0,"viewport_rows":38},"tab_id":"w1:t2","terminal_id":"term_662ea7199fb1b2","workspace_id":"w1"},"tab":{"agent_status":"unknown","focused":false,"label":"first","number":2,"pane_count":1,"tab_id":"w1:t2","workspace_id":"w1"},"type":"tab_created"}}`;

export const TAB_CLOSED = `{"id":"cli:tab:close","result":{"type":"ok"}}`;

/** What `tab close` said on stderr, exit 1, for a tab that was already gone. */
export const TAB_NOT_FOUND = `{"error":{"code":"tab_not_found","message":"tab w2:t99 not found"},"id":"cli:tab:close"}`;

/** `pane run`, `pane report-agent`, `pane report-metadata` and `pane release-agent` each printed nothing and exited 0. */
export const PANE_COMMAND_SILENT = "";

/** What `pane close` said on stderr, exit 1, for a pane that was already gone. */
export const PANE_NOT_FOUND = `{"error":{"code":"pane_not_found","message":"pane w1:p3 not found"},"id":"cli:pane:close"}`;
