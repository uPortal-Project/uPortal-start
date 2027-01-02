-- For hsqlStop. Only a checkpoint frees the space of deleted texts, and only if one was deleted
-- since the start. It waits for the open transactions of others, so this makes none while anybody
-- else is connected.
* OTHERS ~
SELECT COUNT(*) - 1 FROM INFORMATION_SCHEMA.SYSTEM_SESSIONS;
* if (*OTHERS == 0)
    CHECKPOINT;
* else
    \p IN USE
* end if
