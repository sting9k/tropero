---
name: tropero-model-council
description: Ask the same question of agents running different models and use where they disagree to find what needs checking. Load this for a judgement call with real consequences, such as a design choice or a diagnosis, not for facts that can simply be looked up.
---

# Model council

Use this for a question where a confident wrong answer would be expensive: a
design choice, the diagnosis of a failure, a reading of an unclear requirement.
Different models make different mistakes, so the places where they disagree show
you where to look. For something a command or a document can settle, run the
command or read the document instead.

Agreement between models is not proof. They share training data and can share a
mistake.

1. **Write one question** that can be answered on its own, with the material
   needed to answer it in `files`. Ask for the answer, the reasons, and what
   would change the answer. Every member gets exactly the same task.
2. **Delegate two or three read-only agents in one turn** (`researcher` or
   `reviewer`), each with a different `model`. Do not tell any of them what you
   expect, and do not show one member another's answer.
3. **Lay the answers side by side.** List what all of them say, and what only
   some say. Do not count votes: an answer held by two of three is not thereby
   right.
4. **Check the disagreements.** Each point where the members differ is a claim
   that can usually be tested: read the code, run the case, find the document.
   Do that yourself where reading is enough, or delegate it to a `validator`. A disagreement you cannot
   test is not yours to settle: pass it on to whoever gave you the question,
   with both positions stated fairly.
5. **Report** the answer you settled on, which disagreements you resolved and
   how, and which you are passing on.
