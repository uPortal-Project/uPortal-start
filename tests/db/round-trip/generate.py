#!/usr/bin/env python3
"""Writes entity files of a portal with many people and groups, for tests/db/round-trip.sh.

Usage: generate.py <directory> <people> <groups>

* Every person has a local account. Everybody but one in ten is in one large group.
* The groups form a tree with ten branches at each level. Each holds up to ten people.
* Every tenth group has four permissions.
"""

import sys
from pathlib import Path
from xml.sax.saxutils import escape

PERSON = "org.apereo.portal.security.IPerson"
GROUP = "org.apereo.portal.groups.IEntityGroup"
BRANCHES = 10
MEMBERS = 10
TARGETS = 4


def person(number):
    return f"rt-person-{number:06}"


def group(number):
    return f"RT Group {number:05}"


def write(directory, kind, name, text):
    path = directory / kind / f"{name}.xml"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n{text}\n', encoding="utf-8")


def write_group(directory, name, children):
    write(
        directory,
        "group_membership",
        name.replace(" ", "_") + ".group-membership",
        '<group script="classpath://org/apereo/portal/io/import-group_membership_v5-0.crn">'
        f"<name>{escape(name)}</name><entity-type>{PERSON}</entity-type><creator>system</creator>"
        f"<description>{escape(name)} &amp; Förderkreis</description>"
        f"<children>{''.join(children)}</children></group>",
    )


def main(directory, people, groups):
    names = [person(number) for number in range(people)]
    for number, name in enumerate(names):
        write(
            directory,
            "user",
            name + ".user",
            '<user xmlns="https://source.jasig.org/schemas/uportal/io/user" version="4.0"'
            f' username="{name}"><default-user>defaultTemplateUser</default-user>'
            "<password>(MD5)mhmjKvf2F3gPizS9DrA+CsFmqj74oTSb</password>"
            f"<attribute><name>givenName</name><value>Zoë {number}</value></attribute>"
            f"<attribute><name>phone</name><value>1-{number}</value><value>2-{number}</value></attribute>"
            "</user>",
        )

    large = [f"<literal>{name}</literal>" for number, name in enumerate(names) if number % 10]
    write_group(directory, "RT Everybody", large)
    for number in range(groups):
        first = number * BRANCHES + 1
        nested = [f"<group>{group(child)}</group>" for child in range(first, min(first + BRANCHES, groups))]
        members = {names[(number * 7 + step * 13) % people] for step in range(MEMBERS)}
        write_group(directory, group(number), nested + [f"<literal>{name}</literal>" for name in sorted(members)])
        if number % 10 == 0:
            targets = "".join(
                f'<target permission-type="{"DENY" if step == 1 else "GRANT"}">'
                f"<literal>rt-target-{step}</literal></target>"
                for step in range(TARGETS)
            )
            write(
                directory,
                "permission_set",
                f"RT_Group_{number:05}__VIEW_USER__UP_USERS.permission-set",
                '<permission-set script="classpath://org/apereo/portal/io/import-permission_set_v5-0.crn">'
                f"<owner>UP_USERS</owner><principal-type>{GROUP}</principal-type>"
                f"<principal><group>{group(number)}</group></principal><activity>VIEW_USER</activity>"
                f"{targets}</permission-set>",
            )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]))
