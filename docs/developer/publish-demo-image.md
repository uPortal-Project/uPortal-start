# Publishing the demo image

`.github/workflows/publish-demo-image.yml` publishes `apereo/uportal-demo` on Docker Hub when a maintainer
pushes the tag of a release. This page is for maintainers: the settings to make once, and the steps of a
release.

## How it is protected

| Job | What it can do |
| --- | --- |
| `release`, `build`, `assemble`, `rehearse` | Read the repository. They run the build, with everything that it downloads |
| `publish` | Push to `apereo/uportal-demo`, after a maintainer's approval. It runs nothing from the repository or the build |
| `attest` | Sign the image. It can't push |

* There is no stored password. Docker Hub trusts GitHub's word about the job (OpenID Connect) and gives it a
  token that ends after 30 minutes.
* A pull request, an issue or a comment can't start the workflow. In a fork, every run is a dry run.
* `publish` checks that the tag is still on the commit of the run. It takes the image that `assemble` made, and
  checks its digest and those of its parts before it signs in. It doesn't replace a version that exists.
* GitHub refuses every cache to the workflow (`cache-mode: none`), so another workflow can't leave something
  there for it.

**A tag runs the workflow file of its own commit,** not the one of the default branch. Docker Hub sees only
the repository and the environment, not the file. So what protects the push is the settings below and the
person who approves it.

**What this doesn't stop.** A library that turns bad, and that the build downloads, ends up in the image.
The signature then only says that our workflow built it, and the list of what is in the image comes
from the same build. The build has no list of checksums for its libraries.

## Which Docker plan

Docker Hub has OpenID Connect for organizations with a Team or Business subscription, or in the
Docker-Sponsored Open Source program. An owner of `apereo` sees the plan in Docker Home, under Billing. Under
Identity & auth, OIDC connections, "Create OIDC connection" shows whether it is possible.

If it isn't, use "Push by hand" below. Don't store a personal access token on GitHub in its place, because
Docker can't limit one to one repository.

## Settings, once

An administrator has to make these by hand. The table has them by what happens if one is forgotten, the
worst first. Make them in the order of the numbers, because GitHub creates an environment that is
missing when a workflow first uses it, without any protection.

| Setting | If it is forgotten |
| --- | --- |
| 1. The environment `docker-hub` | Everybody who can push a branch can publish |
| 5. The exact subject on Docker Hub | With a wildcard, the same |
| 2. The tag ruleset | They can sign any image as a release, and ask for its approval |
| 6. Old tokens, members and automated builds on Docker Hub | Those can push without any of this |
| 1. Required reviewers | Everybody who can push a tag can publish |
| 1. Tags only | A run of any branch can wait for an approval |
| 7. Immutable tags | Whoever can push can replace a version |
| 3. Reviews on the default branch | A bad change can get into the next release |
| 1. No self-review | One person can publish alone |

On GitHub, in `uPortal-Project/uPortal-start`:

1. **The environment.** Settings, Environments: `docker-hub`, with
   * "Required reviewers": the people who may approve a release, at least two
   * "Prevent self-review"
   * "Allow administrators to bypass configured protection rules" turned off
   * "Deployment branches and tags": "Selected branches and tags", with one rule of the type Tag, `v*`
2. **The tag ruleset.** Settings, Rules, Rulesets: a tag ruleset for `v*`, with the enforcement status
   "Active", and with "Restrict creations", "Restrict updates" and "Restrict deletions". Only the people who
   make releases may bypass it. It is also all that protects the signatures. The job `attest` has no
   environment, because every job in one could sign in to Docker Hub.
3. **The default branch.** A branch ruleset, "Active" and without a bypass, with "Block force pushes" and
   "Require a pull request before merging". In the latter, turn on `Dismiss stale pull request approvals
   when new commits are pushed` and `Require review from Code Owners`. The last one needs a file
   `.github/CODEOWNERS`, which the repository doesn't have yet. Give the release team `.github/`, `docker/`,
   `etc/docker/`, `gradle/`, `buildSrc/` and `tests/docker/` in it.
4. **Actions.** Settings, Actions, General: read-only permissions for the default token, and "Require actions
   to be pinned to a full-length commit SHA".

On Docker Hub, in the organization `apereo`:

5. **The connection.** Docker Home, Identity & auth, OIDC connections: one connection with one ruleset.
   * Subject claim: `repo:uPortal-Project/uPortal-start:environment:docker-hub`, without a wildcard. If the
     repository uses immutable subject claims, GitHub adds numbers to both names. The "Failures" tab of the
     connection shows what GitHub sent.
   * Resource: the repository `apereo/uportal-demo`. Scope: "Image Push" only.
6. **Who else can push.** Delete old personal and organization access tokens that can push to the repository.
   Look at the members and teams with write access to it, and remove an automated build that is linked to it.
7. **Tags that can't change.** In the settings of `apereo/uportal-demo`: "Specific tags are immutable", with
   `^[0-9]+\.[0-9]+\.[0-9]+$`. The pattern must not match `latest`, which each release
   moves.

Back on GitHub:

8. Add the variable `DOCKERHUB_OIDC_CONNECTIONID` to the environment `docker-hub`, with the ID of the
   connection. It isn't a secret.
9. **Try the lock.** Push a branch with this workflow. GitHub has to refuse the job, because the branch isn't
   allowed to deploy to `docker-hub`. If it runs or waits for an approval, setting 1 is wrong. Delete the
   branch afterwards.

   ```yaml
   name: Try the lock
   on: push
   permissions: {}
   jobs:
     try:
       runs-on: ubuntu-24.04
       environment: docker-hub
       steps:
         - run: echo "The environment docker-hub is open to branches"
   ```

There is no token to renew. Look at the reviewers and at the bypass lists when somebody joins or leaves.

Deactivate the connection on Docker Hub before you delete the environment or give it another name. GitHub
makes a new one without protection when a workflow next uses the old name. Also check the connection's
subject after you rename or move the repository.

## A release

1. Wait until uPortal's release is on Maven Central. The build takes it from there.
2. Set `uPortalVersion` in `gradle.properties.example` to it, such as `6.0.0`, and merge that. With the
   first 6.0, `CI` starts to run its Playwright job.
3. Start `Publish demo image` by hand on the default branch. That is a dry run. It has to pass.
4. Push the tag `v6.0.0` for that commit. The tag has to be `v` and the `uPortalVersion`.
5. `Publish on Docker Hub` waits for an approval. See the next list.
6. Run the check in `docs/docker-images.md`, "The demo image".

**Before you approve,** look at the page of the run:

* It is a run of `Publish demo image`, and a pushed tag started it.
* Its commit is the one you expect, and that commit is on the default branch. Compare the commit that the run
  shows, and not only the name of the tag, because a tag can move.
* `.github/workflows/publish-demo-image.yml` at that commit is the reviewed file. Compare it with the default
  branch.
* The jobs before it passed.

Approve within two weeks. After 30 days GitHub ends a waiting job and deletes the files of the run. A run
can't be started again after that either. If something fails after that, somebody who may
bypass the tag ruleset has to delete the tag and push it again. That makes a new image, so it works only
while the version isn't published yet.

**If `Attest the image` fails,** run the failed jobs again. The image may be public by then, but its check
fails. Don't run all jobs again: they build another image, and `publish` refuses it because the version
exists.

**If the tag was wrong,** reject the waiting run first. Then delete the tag and push the right one. `publish`
refuses the old run in any case. GitHub's documentation doesn't say whether a waiting run holds up a new
one for the same tag.

A release can't be published twice. For a fix, make a new version.

## Push by hand

This is for the time without OpenID Connect. Everything else stays the same, also the approval and the
signature.

* In the settings above, leave out 5 and 8. Add the variable `DOCKERHUB_PUSH` with the value `by-hand` to the
  environment `docker-hub`. `publish` then checks the image and doesn't push it.
* After the run has ended, a member of `apereo` who may push to the repository does the rest on their own
  machine, with a checkout of the default branch:

  ```console
  gh auth login
  skopeo login docker.io
  .github/scripts/push-demo-image.sh <id of the run>
  skopeo logout docker.io
  ```

  Sign in to Docker Hub with a personal access token that ends after a few days, and delete it afterwards.
  The script checks the tag, the image and its signature, and pushes exactly the image that was approved.

## Dry runs

A run that somebody starts by hand, a push to `master` that changes one of the workflow's `paths`, and
every run in a fork are dry runs. A dry run does everything except the push to Docker Hub and the signing. `rehearse` runs the steps of
`publish` that check and push the image, with a registry of its own. It doesn't try the sign-in to Docker
Hub, the approval and the signing. The first release is their first test, and so it is for
`push-demo-image.sh`.
