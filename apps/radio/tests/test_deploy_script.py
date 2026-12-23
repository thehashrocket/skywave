"""deploy/deploy.sh and deploy/forced-command.sh, run in a scratch clone with a fake docker on PATH."""

import os
import stat
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]

# What deploy.sh asks of docker: compose up, image prune, compose ps and the health check.
FAKE_DOCKER = """#!/usr/bin/env bash
case "$1" in
  inspect) echo healthy ;;
  compose) [[ "$*" == *" ps -q radio" ]] && echo radioid ;;
esac
exit 0
"""


def git(cwd: Path, *args: str) -> str:
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@example.invalid",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@example.invalid",
    }
    return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture
def box(tmp_path: Path):
    """An origin with three commits on main (a, b, c) and one on a side branch, and the Droplet's clone at a."""
    work = tmp_path / "work"
    work.mkdir()
    git(work, "init", "-q", "-b", "main")
    (work / "deploy").mkdir()
    for name in ("deploy.sh", "forced-command.sh"):
        (work / "deploy" / name).write_bytes((REPO / "deploy" / name).read_bytes())
        (work / "deploy" / name).chmod(0o755)
    shas = {}
    for name in ("a", "b", "c"):
        (work / "file").write_text(name)
        git(work, "add", "-A")
        git(work, "commit", "-q", "-m", name)
        shas[name] = git(work, "rev-parse", "HEAD")
    git(work, "checkout", "-q", "-b", "side", shas["a"])
    (work / "file").write_text("side")
    git(work, "commit", "-q", "-am", "side")
    shas["side"] = git(work, "rev-parse", "HEAD")
    git(work, "checkout", "-q", "main")
    origin = tmp_path / "origin.git"
    git(tmp_path, "clone", "-q", "--bare", str(work), str(origin))
    clone = tmp_path / "skywave"
    git(tmp_path, "clone", "-q", str(origin), str(clone))
    git(clone, "reset", "-q", "--hard", shas["a"])
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    docker = bin_dir / "docker"
    docker.write_text(FAKE_DOCKER)
    docker.chmod(docker.stat().st_mode | stat.S_IEXEC)
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"}

    def run(script: str, *args: str, original: str | None = None):
        e = dict(env)
        if original is not None:
            e["SSH_ORIGINAL_COMMAND"] = original
        return subprocess.run(
            ["bash", str(clone / "deploy" / script), *args], env=e, capture_output=True, text=True, timeout=60
        )

    return clone, shas, run


# Value: protects=after CI the box deploys exactly the commit CI passed, though main has moved on since, and a later run for an older commit never steps the box back; fails_when=a commit id is pulled as "main" (whatever is newest, perhaps untested), or an out-of-order run redeploys the older commit; why_new=whole-repo review 2026-12-22: the workflow sent the branch name; seam=a scratch origin and clone, fake docker; no_claim=the real Droplet, GitHub's side of the fetch, or the image build
def test_a_commit_id_deploys_that_commit_and_never_steps_back(box):
    clone, shas, run = box
    done = run("deploy.sh", shas["b"])
    assert done.returncode == 0, done.stderr
    assert git(clone, "rev-parse", "HEAD") == shas["b"]  # not c, main's head
    assert "radio is healthy" in done.stdout

    assert run("deploy.sh", shas["c"]).returncode == 0
    assert git(clone, "rev-parse", "HEAD") == shas["c"]
    late = run("deploy.sh", shas["b"])  # the older run finishing last
    assert late.returncode == 0
    assert git(clone, "rev-parse", "HEAD") == shas["c"]
    assert "already at" in late.stdout


# Value: protects=the deploy key can't deploy a commit that isn't on main by its id, or one that doesn't exist; fails_when=any fetched commit id is checked out and built; why_new=commit ids are a new thing the key may send; seam=as above; no_claim=branch names, which the key could always deploy
@pytest.mark.parametrize("which", ["side", "missing"])
def test_a_commit_off_main_is_refused(box, which):
    clone, shas, run = box
    ref = shas["side"] if which == "side" else "0" * 40
    refused = run("deploy.sh", ref)
    assert refused.returncode == 2
    assert "not a commit on main" in refused.stderr
    assert git(clone, "rev-parse", "HEAD") == shas["a"]


# Value: protects=a branch name still deploys that branch's head, by hand and through the forced command, also from the detached state a commit deploy leaves, and the forced command passes a commit id through and refuses anything else; fails_when=the by-hand path breaks after a commit deploy, or the forced command lets through a second word or shell text; why_new=deploy.sh now has two paths; seam=as above; no_claim=sshd's handling of the forced command
def test_a_branch_still_deploys_and_the_forced_command_takes_either(box):
    clone, shas, run = box
    assert run("forced-command.sh", original=shas["b"]).returncode == 0
    assert git(clone, "rev-parse", "HEAD") == shas["b"]
    assert run("deploy.sh").returncode == 0  # main, from a detached HEAD
    assert git(clone, "rev-parse", "HEAD") == shas["c"]
    assert git(clone, "rev-parse", "--abbrev-ref", "HEAD") == "main"
    assert run("forced-command.sh", original="side").returncode == 0
    assert git(clone, "rev-parse", "HEAD") == shas["side"]
    for bad in (f"main {shas['c']}", "main; rm -rf /", "../x"):
        assert run("forced-command.sh", original=bad).returncode == 2
    assert git(clone, "rev-parse", "HEAD") == shas["side"]
