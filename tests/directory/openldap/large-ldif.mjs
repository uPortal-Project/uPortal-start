// Prints a directory of 50,000 people for large-directory.spec.ts, for slapadd:
//
//   node tests/directory/openldap/large-ldif.mjs > large.ldif
//
// person0 to person39999 are in cn=students and person40000 to person49999 in cn=staff. Each of 2,000
// courses has 50 students, and each of 100 departments has 20 courses in it. A student is in 2 or 3
// courses. Passwords are the user names.

/* global console */

const PEOPLE = 50_000;
const STUDENTS = 40_000;
const COURSES = 2_000;
const BASE = "dc=example,dc=edu";

const person = (i) => `uid=person${i},ou=people,${BASE}`;
const course = (i) => `cn=course${i},ou=groups,${BASE}`;
const entry = (dn, ...lines) => console.log(`dn: ${dn}\n${lines.join("\n")}\n`);
const range = (length, from = 0) => Array.from({ length }, (_, i) => from + i);
const group = (name, members) =>
  entry(
    `cn=${name},ou=groups,${BASE}`,
    "objectClass: groupOfNames",
    `cn: ${name}`,
    ...members.map((member) => `member: ${member}`),
  );

entry(
  BASE,
  "objectClass: dcObject",
  "objectClass: organization",
  "o: Example",
  "dc: example",
);
// personAttributesContext.xml reads accounts too, and there are none here
for (const ou of ["people", "groups", "accounts"])
  entry(`ou=${ou},${BASE}`, "objectClass: organizationalUnit", `ou: ${ou}`);
// Not the rootdn, which has no limits. start.sh gives limited 1000 entries for each search
for (const account of ["reader", "limited"])
  entry(
    `cn=${account},${BASE}`,
    "objectClass: organizationalRole",
    "objectClass: simpleSecurityObject",
    `cn: ${account}`,
    "userPassword: portal",
  );
for (const i of range(PEOPLE))
  entry(
    person(i),
    "objectClass: inetOrgPerson",
    `uid: person${i}`,
    `cn: Pat Person${i}`,
    "givenName: Pat",
    `sn: Person${i}`,
    `displayName: Pat Person${i}`,
    `mail: person${i}@example.edu`,
    `userPassword: person${i}`,
  );
group("students", range(STUDENTS).map(person));
group("staff", range(PEOPLE - STUDENTS, STUDENTS).map(person));
for (const c of range(COURSES))
  group(
    `course${c}`,
    range(50).map((n) => person((c * 20 + n * 797) % STUDENTS)),
  );
for (const d of range(100))
  group(`department${d}`, range(20, d * 20).map(course));
