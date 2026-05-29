# animus-subject-statuspage-events

Atlassian Statuspage public events subject backend plugin for Animus.

## Install

```sh
animus plugin install launchapp-dev/animus-subject-statuspage-events --signature-policy strict
```

## Configuration

```sh
export STATUSPAGE_BASE_URL=https://www.githubstatus.com
```

Optional:

```sh
export STATUSPAGE_INCLUDE=all
export STATUSPAGE_QUERY=actions
export STATUSPAGE_LIMIT=50
```

`STATUSPAGE_INCLUDE` can be `all`, `incidents`, `unresolved`, `scheduled`,
`upcoming`, or `active`.

## Subject Kind

`statuspage.event`

Subjects map public Statuspage incidents and scheduled maintenance records into
Animus with event type, impact, native status, component state, latest update,
and status page metadata.
