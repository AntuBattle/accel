import Foundation
import Testing
@testable import InfinitaryKit

/// INA-29: task search finds a task by every typed word, in any order, over its key, title and goal, as the Mac's
/// search does (`matchesEveryWord`, src/shared/searchText.ts), where the phone matched one phrase in the title or key.
struct PhoneTaskSearchTests {
    @Test func everyWordMatchesInAnyOrder() {
        let fields: [String?] = ["INF-2931", "Ring the harbour bell", nil]
        #expect(PhoneTaskList.matchesEveryWord(PhoneTaskList.searchWords("bell harbour"), fields))
        #expect(PhoneTaskList.matchesEveryWord(PhoneTaskList.searchWords("harbour bell"), fields))
        #expect(!PhoneTaskList.matchesEveryWord(PhoneTaskList.searchWords("bell lamp"), fields))
    }

    @Test func eachWordMayBeInADifferentField() {
        let fields: [String?] = ["INF-2931", "Ring the bell", "Ring it before the storm."]
        #expect(PhoneTaskList.matchesEveryWord(PhoneTaskList.searchWords("2931 STORM bell"), fields))
    }

    @Test func noWordsMatchNothingAndRepeatsCountOnce() {
        #expect(!PhoneTaskList.matchesEveryWord([], ["x"]))
        #expect(PhoneTaskList.searchWords("  Bell   bell\tHARBOUR ") == ["bell", "harbour"])
    }

    @Test func aTypographicApostropheReadsAsThePlainOne() {
        #expect(PhoneTaskList.matchesEveryWord(PhoneTaskList.searchWords("master's"), [nil, "Answer the master\u{2019}s question", nil]))
    }

    /// The same words in either order list the same rows of the Mac's recorded board.
    @Test func theListFindsTheSameRowsWhateverTheOrder() throws {
        struct Fixture: Decodable { let readings: [Reading] }
        struct Reading: Decodable { let name: String; let board: PhoneBoard }
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskList.generated", withExtension: "json", subdirectory: "Fixtures"))
        let board = try #require(JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)).readings.first { $0.name == "several projects" }).board
        func keys(_ query: String) -> [String] {
            PhoneTaskList(board: board, cards: [], query: query).parts.flatMap { $0.rows.map(\.task.key) }
        }
        #expect(keys("bell harbour") == ["INF-2931"])
        #expect(keys("harbour bell") == ["INF-2931"])
        #expect(keys("2931 bell") == ["INF-2931"])
        #expect(keys("bell harbour lamp").isEmpty)
    }
}
