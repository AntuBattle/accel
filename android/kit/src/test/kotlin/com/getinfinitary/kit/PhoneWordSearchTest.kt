package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * INA-29, part word-search (the captain: "a proper hierarchical task view"): the Tasks list matches typed text as the
 * Mac does (`matchesEveryWord`, src/shared/searchText.ts), every word in any order over a task's key, title and goal, so
 * "terminal Herder" and "Herder terminal" find the same tasks. A part the computer found among its older matches names
 * its parent. The iPhone's `PhoneTaskListTests`.
 */
class PhoneWordSearchTest {
    @Before fun words() = EnglishWords.use()

    private fun row(id: String, key: String, title: String, goal: String? = null, parent: String? = null, closed: Boolean = false): Map<String, Any?> =
        mutableMapOf<String, Any?>(
            "id" to id, "key" to key, "projectId" to "p-har", "parentId" to parent, "kind" to "work", "title" to title,
            "status" to if (closed) "done" else "open", "createdAt" to 1_793_000_000_000, "startPolicy" to "when-ready",
            "blockedBy" to emptyList<Any>(), "waitingCardId" to null,
        ).also {
            if (goal != null) it["goal"] = goal
            if (closed) { it["closedAt"] = 1_793_100_000_000; it["closedReason"] = "finished" }
        }

    private fun board(vararg tasks: Map<String, Any?>): PhoneBoard = PhoneBoard.read(json(mapOf(
        "seq" to 1, "tasks" to tasks.toList(), "projects" to listOf(mapOf("id" to "p-har", "name" to "Harbour")),
    )))

    private fun keys(query: String, vararg tasks: Map<String, Any?>, earlier: List<Map<String, Any?>> = emptyList()): List<String> =
        PhoneTaskList(board(*tasks), emptyList(), query, null, earlier.map { PhoneTask.read(json(it)) })
            .parts.flatMap { part -> part.rows.map { it.task.key } }

    private val herder = row("t-1", "INA-1", "Continue the Herder card", "Open a terminal for the Herder")
    private val chart = row("t-2", "INA-2", "Chart the outer harbour", "Chart before the storm")

    @Test fun everyWordMatchesInAnyOrder() {
        assertEquals(listOf("INA-1"), keys("terminal Herder", herder, chart))
        assertEquals(listOf("INA-1"), keys("Herder terminal", herder, chart))
    }

    @Test fun eachWordMayBeInADifferentField() {
        assertEquals("a word in the key, one in the title, one in the goal", listOf("INA-1"), keys("ina-1 card terminal", herder, chart))
    }

    @Test fun aWordNoFieldHoldsMatchesNothing() {
        assertEquals(emptyList<String>(), keys("terminal storm", herder, chart))
    }

    @Test fun repeatedAndPaddedWordsReadOnce() {
        assertEquals(listOf("INA-2"), keys("  Chart   chart ", herder, chart))
    }

    @Test fun curlyQuotesReadAsAKeyboardTypesThem() {
        val task = row("t-3", "INA-3", "What’s new in the harbour")
        assertEquals(listOf("INA-3"), keys("what's new", task))
    }

    @Test fun anOlderMatchedPartNamesItsParent() {
        val parent = row("t-9", "INA-9", "Plan the harbour", closed = true)
        val part = row("t-10", "INA-10", "Chart the inner harbour", parent = "t-9", closed = true)
        val list = PhoneTaskList(board(chart), emptyList(), "inner harbour", null, listOf(PhoneTask.read(json(part)), PhoneTask.read(json(parent))))
        val earlier = list.parts.single { it.section == PhoneTaskList.Section.earlier }
        val found = earlier.rows.first { it.task.key == "INA-10" }
        assertEquals("INA-9", list.partOf(found, earlier))
        assertNull("the parent is no part of anything", list.partOf(earlier.rows.first { it.task.key == "INA-9" }, earlier))
    }

    @Test fun aPartWhoseParentIsNotKnownNamesNoParent() {
        val part = row("t-10", "INA-10", "Chart the inner harbour", parent = "t-gone", closed = true)
        val list = PhoneTaskList(board(chart), emptyList(), "inner", null, listOf(PhoneTask.read(json(part))))
        val earlier = list.parts.single { it.section == PhoneTaskList.Section.earlier }
        assertNull(list.partOf(earlier.rows.single(), earlier))
    }
}
