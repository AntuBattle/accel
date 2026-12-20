import Foundation
import Testing
@testable import InfinitaryKit

/// INA-29, the captain: "a proper hierarchical task view". The phone's record lays a parent's parts out as the Mac's
/// record does (`treeLayout`, src/renderer/src/cards/RecordTree.tsx; src/core/tasks/taskTree.test.ts): Now, Later and
/// Done, each part opening onto its own parts, the dropped ones folded into one Stopped row, and the captain's choices
/// listed under the key of the task whose card they were.
struct PhoneRecordTreeTests {
    /// A tree as `tasks.detail` sends it: a started part with a part of its own, a part waiting for Start, a finished
    /// one, a dropped one, and a finished one with work still open under it.
    private static let json = """
    {"nodes":[
      {"id":"a","parentId":"r","key":"INA-1","title":"Draw the tree","status":"active","closedReason":null,"group":"working","mark":"working","word":"Working","parts":1},
      {"id":"a1","parentId":"a","key":"INA-2","title":"Read the parts","status":"active","closedReason":null,"group":"working","mark":"working","word":"Working","parts":0},
      {"id":"b","parentId":"r","key":"INA-3","title":"Group the board","status":"open","closedReason":null,"group":"backlog","mark":"backlog","word":"Backlog","parts":0},
      {"id":"c","parentId":"r","key":"INA-4","title":"Plan it","status":"done","closedReason":"answered","group":"landed","mark":"done","word":"Answered","parts":0},
      {"id":"d","parentId":"r","key":"INA-5","title":"Try a map","status":"dropped","closedReason":"dropped","group":null,"mark":"dropped","word":"Dropped","parts":0},
      {"id":"e","parentId":"r","key":"INA-6","title":"Find the words","status":"done","closedReason":"landed","group":"landed","mark":"done","word":"Landed","parts":1},
      {"id":"e1","parentId":"e","key":"INA-7","title":"Match them","status":"open","closedReason":null,"group":"waiting","mark":"waiting","word":"Waiting","wait":"waits on you","parts":0}
    ],"choices":[
      {"taskId":"r","cardId":"card-1","cardTitle":"Plan the tree","chosen":"Approve and build","answers":[{"question":"board_view","labels":["No, only in the record"]}],"at":1},
      {"taskId":"a1","cardId":"card-2","cardTitle":"Merge the tree","answers":[],"at":2}
    ]}
    """

    private func layout() throws -> PhoneRecordTree {
        PhoneRecordTree(rootId: "r", tree: try JSONDecoder().decode(PhoneTaskTree.self, from: Data(Self.json.utf8)))
    }

    @Test func partsGroupNowLaterAndDoneAtAnyDepth() throws {
        let tree = try layout()
        // A finished part with open work under it stays in Now so that work is not hidden behind Done.
        #expect(tree.rows(.now).map(\.id) == ["a", "a1", "e", "e1"])
        #expect(tree.rows(.later).map(\.id) == ["b"])
        // The dropped part sits in the Stopped fold, closed at first.
        #expect(tree.rows(.done).map(\.id) == ["c", PhoneRecordTree.stoppedID])
        #expect(tree.rows(.now).map(\.level) == [1, 2, 1, 2])
    }

    @Test func theStoppedFoldOpensOntoItsDroppedParts() throws {
        let tree = try layout()
        let stopped = try #require(tree.rows(.done).last)
        #expect(stopped.node == nil && stopped.stopped == 1 && stopped.expandable && !stopped.open)
        let open = tree.rows(.done, chosen: [PhoneRecordTree.stoppedID: true])
        #expect(open.map(\.id) == ["c", PhoneRecordTree.stoppedID, "d"])
        #expect(open.last?.level == 2)
    }

    @Test func aRowThePersonClosedStaysClosed() throws {
        let tree = try layout()
        #expect(tree.rows(.now, chosen: ["a": false]).map(\.id) == ["a", "e", "e1"])
        #expect(tree.rows(.now, chosen: ["a": false]).first?.open == false)
    }

    @Test func aPartWithNoPartsOfItsOwnHasNothingToOpen() throws {
        let row = try #require(try layout().rows(.later).first)
        #expect(!row.expandable)
    }

    @Test func choicesNameTheTaskWhoseCardTheyWere() throws {
        let decisions = try layout().decisions(rootKey: "INA-0", rootId: "r")
        #expect(decisions.map(\.key) == ["INA-0", "INA-2"])
        #expect(decisions.map(\.card) == ["Plan the tree", "Merge the tree"])
        #expect(decisions[0].lines == [PhoneMessages.recordTreeChose(label: "Approve and build"),
                                       PhoneMessages.recordTreeAnswer(labels: "No, only in the record", question: "board_view")])
        #expect(decisions[1].lines.isEmpty)
    }
}
