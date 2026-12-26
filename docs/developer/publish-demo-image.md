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
* `publish` takes the image that `assemble` made, and checks its digest and those of its parts before it signs
  in. It takes the version from the tag, and it doesn't replace a version that exists.
* GitHub refuses every cache to the workflow (`cache-mode: none`), so another workflow can't leave something
  there for it.

**What this doesn't stop.** A library that turns bad, and that the build downloads, ends up in the image.
The signature then only says that our workflow built it, and the list of what is in the image comes
from the same build. The build has no list of checksums for its libraries. Nor does it stop a bad change that passed review, or a maintainer who approves a bad tag.

## Settings, once

An administrator has to make these by hand, in this order. GitHub creates an environment that is missing
when a workflow first names it, without any protection, so Docker Hub comes last.

On GitHub, in `uPortal-Project/uPortal-start`:

1. **Rules for tags.** Settings, Rules, Rulesets: a tag ruleset for `v*` with "Restrict creations",
   "Restrict updates" and "Restrict deletions". Only the people who make releases may bypass it.
2. **The environment.** Settings, Environments: `docker-hub`, with
   * "Required reviewers": the people who may approve a release, at least two
   * "Prevent self-review"
   * "Allow administrators to bypass configured protection rules" turned off
   * "Deployment branches and tags": "Selected branches and tags", with one rule of the type Tag, `v*`
3. **Actions.** Settings, Actions, General: read-only permissions for the default token, and "Require actions
   to be pinned to a full-length commit SHA".
4. **The default branch.** Require a review for each pull request, and for `.github/` one of a maintainer
   (a `CODEOWNERS` file).

On Docker Hub, in the organization `apereo`:

5. **The connection.** Docker Home, Identity & auth, OIDC connections: one connection with one ruleset.
   * Subject claim: `repo:uPortal-Project/uPortal-start:environment:docker-hub`, without a wildcard. If the
     repository uses immutable subject claims, GitHub adds numbers to both names. The "Failures" tab of the
     connection shows what GitHub sent.
   * Resource: the repository `apereo/uportal-demo`. Scope: "Image Push" only.
6. **Tags that can't change.** In the settings of `apereo/uportal-demo`: "Specific tags are immutable", with
   `^[0-9]+\.[0-9]+\.[0-9]+$`. The pattern must not match `latest`, which each release
   moves.
7. Delete old personal and organization access tokens that can push to the repository.

Back on GitHub:

8. Add the variable `DOCKERHUB_OIDC_CONNECTIONID` to the environment `docker-hub`, with the ID of the
   connection. It isn't a secret.

OIDC connections need a Docker Team or Business subscription, or the Docker-Sponsored Open Source program. If
`apereo` has none of them, don't put a personal access token in its place, because Docker can't limit one to
one repository. Push the image by hand until then.

There is no token to renew. Look at the reviewers and at the bypass list when somebody joins or leaves.

Deactivate the connection on Docker Hub before you delete the environment or give it another name. GitHub
makes a new one without protection when a workflow next uses the old name. Also check the connection's
subject after you rename or move the repository.

## A release

1. Wait until uPortal's release is on Maven Central. The build takes it from there.
2. Set `uPortalVersion` in `gradle.properties.example` to it, such as `6.0.0`, and merge that.
3. Start `Publish demo image` by hand on the default branch. That is a dry run. It has to pass.
4. Push the tag `v6.0.0` for that commit. The tag has to be `v` and the `uPortalVersion`.
5. When `Publish on Docker Hub` waits, another maintainer checks that the tag is on the reviewed commit and
   that the jobs before passed, and approves it within 30 days. After that GitHub ends the run and deletes the
   image, and you start all its jobs again.
6. Run the check in `docs/docker-images.md`, "The demo image".

If `Attest the published image` fails, run the failed jobs again, within 30 days of the build. The image is
public by then, but its check fails. Don't run all jobs again: they build another image, and `publish`
refuses it because the version exists. A release can't be published twice: for a fix, make a new version.

## Dry runs

A dry run does everything except the push to Docker Hub and the signing. `rehearse` runs the steps of
`publish` that check and push the image, with a registry of its own. It doesn't try the sign-in to Docker
Hub, the approval and the signing. The first release is their first test.
