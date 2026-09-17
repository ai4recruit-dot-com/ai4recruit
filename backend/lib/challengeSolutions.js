// Model answers for the coding challenges.
//
// A recruiter marking a coding submission has nothing to mark it against. The
// challenge bank stores the question, the starter code and the tests, but never
// an answer - so the answer key had a row of titles and the line "marked by
// their tests", and the CSV had nothing in it at all.
//
// Kept here rather than in questionBank.js on purpose. That file is what the
// candidate is served, and putting worked solutions next to the questions the
// candidate downloads is the one mistake that would matter. Nothing in this
// file is reachable from any candidate route; it is merged in only by the
// recruiter's answer-key endpoints, which sit behind the answer-key feature.
//
// A candidate may answer in any of the languages the editor offers, not only
// the one the starter code happens to be written in, so a reference exists per
// language. Where a challenge is genuinely language-specific - debounce is a
// question about JavaScript's event loop, and a Go version would be a different
// exercise wearing the same name - only the languages it makes sense in are
// given, and `note` says why.

/** The languages a candidate can choose in the editor, in its order. */
export const SOLUTION_LANGUAGES = {
  javascript: 'JavaScript (Node.js)',
  typescript: 'TypeScript',
  python: 'Python 3',
  java: 'Java',
  cpp: 'C++ 17',
  go: 'Go',
  sql: 'SQL',
};

export const CHALLENGE_SOLUTIONS = {
  /* ── JavaScript ──────────────────────────────────────────────────── */
  'js-flatten': {
    approach:
      'Walk the array once. An element is either a value, which goes straight to the output, or another '
      + 'array, which is flattened by the same function and appended. Recursion is what handles "any depth" - '
      + 'a loop with a fixed number of passes only handles the depths you thought of. An explicit stack is '
      + 'equally acceptable and avoids the recursion limit on deeply nested input.',
    complexity: { time: 'O(n) in the total number of elements', space: 'O(d) for the recursion, d = depth' },
    watchFor:
      'Array.prototype.flat() or flat(Infinity) - the question rules it out. Also accept an iterative stack '
      + 'version. A solution that only flattens one level passes the [[1,2],[3,4]] case and fails the nested one.',
    solutions: {
      javascript: `function flatten(arr) {
  const out = [];
  for (const item of arr) {
    if (Array.isArray(item)) out.push(...flatten(item));
    else out.push(item);
  }
  return out;
}

module.exports = flatten;`,

      typescript: `type Nested = Array<number | Nested>;

function flatten(arr: Nested): number[] {
  const out: number[] = [];
  for (const item of arr) {
    if (Array.isArray(item)) out.push(...flatten(item));
    else out.push(item);
  }
  return out;
}

export default flatten;`,

      python: `def flatten(arr):
    out = []
    for item in arr:
        if isinstance(item, list):
            out.extend(flatten(item))
        else:
            out.append(item)
    return out`,

      java: `import java.util.*;

class Solution {
    @SuppressWarnings("unchecked")
    static List<Object> flatten(List<Object> arr) {
        List<Object> out = new ArrayList<>();
        for (Object item : arr) {
            if (item instanceof List) out.addAll(flatten((List<Object>) item));
            else out.add(item);
        }
        return out;
    }
}`,

      cpp: `#include <vector>
using namespace std;

// A nested element is either a leaf value or a list of further elements.
struct Node {
    bool isLeaf;
    int value;
    vector<Node> children;
};

void flattenInto(const vector<Node>& arr, vector<int>& out) {
    for (const Node& n : arr) {
        if (n.isLeaf) out.push_back(n.value);
        else flattenInto(n.children, out);
    }
}

vector<int> flatten(const vector<Node>& arr) {
    vector<int> out;
    flattenInto(arr, out);
    return out;
}`,

      go: `package main

// Nested input arrives as []interface{} holding ints and further slices.
func flatten(arr []interface{}) []int {
	out := []int{}
	for _, item := range arr {
		if nested, ok := item.([]interface{}); ok {
			out = append(out, flatten(nested)...)
			continue
		}
		if v, ok := item.(int); ok {
			out = append(out, v)
		}
	}
	return out
}`,
    },
  },

  'js-debounce': {
    approach:
      'Keep the pending timer in the closure. Every call clears the timer that is waiting and starts a new '
      + 'one, so only a call followed by `delay` of silence ever reaches the wrapped function. Forwarding '
      + '`this` and the arguments matters: a debounced method that loses its receiver is a different function '
      + 'from the one that was passed in.',
    complexity: { time: 'O(1) per call', space: 'O(1)' },
    watchFor:
      'A timer stored outside the closure, so two debounced functions share one timer. Arguments not '
      + 'forwarded. `fn()` called directly instead of through apply, losing `this`. Throttle written by '
      + 'mistake - it fires on the first call rather than the last.',
    note:
      'The question is written against the JavaScript event loop, where the wait is a timer and nothing '
      + 'blocks. The other languages reach the same behaviour with a scheduler or a thread, so the shape of '
      + 'a good answer differs: judge those on cancelling the pending call and on thread safety, not on '
      + 'matching the JavaScript version line for line.',
    solutions: {
      javascript: `function debounce(fn, delay) {
  let timer = null;

  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

module.exports = debounce;`,

      typescript: `function debounce<T extends (...args: any[]) => void>(fn: T, delay: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return function (this: unknown, ...args: Parameters<T>): void {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

export default debounce;`,

      python: `import threading


def debounce(fn, delay_ms):
    """Wraps fn so it runs only after delay_ms of silence.

    The pending timer is cancelled and replaced on every call. The lock matters:
    without it two threads calling at once can both create a timer, and both
    fire.
    """
    delay = delay_ms / 1000.0
    lock = threading.Lock()
    pending = {"timer": None}

    def wrapper(*args, **kwargs):
        with lock:
            if pending["timer"] is not None:
                pending["timer"].cancel()
            timer = threading.Timer(delay, fn, args, kwargs)
            timer.daemon = True          # never hold the process open
            pending["timer"] = timer
            timer.start()

    return wrapper`,

      java: `import java.util.concurrent.*;

/** Runs a task only once the delay has passed with no further calls. */
class Debouncer {
    private final ScheduledExecutorService scheduler =
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "debounce");
            t.setDaemon(true);           // never hold the JVM open
            return t;
        });

    private ScheduledFuture<?> pending;

    public synchronized void call(Runnable task, long delayMs) {
        if (pending != null) pending.cancel(false);
        pending = scheduler.schedule(task, delayMs, TimeUnit.MILLISECONDS);
    }

    public void shutdown() {
        scheduler.shutdownNow();
    }
}`,

      cpp: `#include <atomic>
#include <chrono>
#include <functional>
#include <memory>
#include <thread>

class Debouncer {
public:
    explicit Debouncer(std::chrono::milliseconds delay)
        : delay_(delay),
          latest_(std::make_shared<std::atomic<unsigned long long>>(0)) {}

    // Every call takes the next ticket. The waiting thread runs the function
    // only if no newer call arrived while it slept, which is how the earlier
    // calls are "cancelled" without a cancellable timer.
    //
    // The counter is held by shared_ptr so a detached thread that outlives the
    // Debouncer still has something valid to read.
    void operator()(std::function<void()> fn) const {
        auto latest = latest_;
        const unsigned long long ticket = ++(*latest);

        std::thread([fn, ticket, latest, d = delay_] {
            std::this_thread::sleep_for(d);
            if (latest->load() == ticket) fn();
        }).detach();
    }

private:
    std::chrono::milliseconds delay_;
    std::shared_ptr<std::atomic<unsigned long long>> latest_;
};`,

      go: `package main

import (
	"sync"
	"time"
)

// Debounce returns a function that runs fn only once d has passed with no
// further calls. time.AfterFunc gives a timer that can be stopped, so each
// call cancels the one still waiting and schedules its own.
func Debounce(fn func(), d time.Duration) func() {
	var mu sync.Mutex
	var timer *time.Timer

	return func() {
		mu.Lock()
		defer mu.Unlock()

		if timer != nil {
			timer.Stop()
		}
		timer = time.AfterFunc(d, fn)
	}
}`,
    },
  },

  /* ── Python ──────────────────────────────────────────────────────── */
  'py-two-sum': {
    approach:
      'One pass with a map from value to the index it was seen at. At each number, the number that would '
      + 'complete the pair is target minus this one; if it has already been seen the answer is that index and '
      + 'this one. Storing after the lookup is what stops an element pairing with itself.',
    complexity: { time: 'O(n)', space: 'O(n)' },
    watchFor:
      'The nested-loop O(n²) version - correct, but the hint asks for the map. Storing before the lookup, '
      + 'which lets [3] pair with itself for target 6. Returning the values instead of the indices.',
    solutions: {
      javascript: `function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need), i];
    seen.set(nums[i], i);
  }
  return [];
}

module.exports = twoSum;`,

      typescript: `function twoSum(nums: number[], target: number): number[] {
  const seen = new Map<number, number>();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    const j = seen.get(need);
    if (j !== undefined) return [j, i];
    seen.set(nums[i], i);
  }
  return [];
}

export default twoSum;`,

      python: `def two_sum(nums, target):
    seen = {}
    for i, n in enumerate(nums):
        need = target - n
        if need in seen:
            return [seen[need], i]
        seen[n] = i
    return []`,

      java: `import java.util.*;

class Solution {
    static int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            if (seen.containsKey(need)) return new int[] { seen.get(need), i };
            seen.put(nums[i], i);
        }
        return new int[] {};
    }
}`,

      cpp: `#include <vector>
#include <unordered_map>
using namespace std;

vector<int> twoSum(const vector<int>& nums, int target) {
    unordered_map<int, int> seen;
    for (int i = 0; i < (int)nums.size(); i++) {
        int need = target - nums[i];
        auto it = seen.find(need);
        if (it != seen.end()) return { it->second, i };
        seen[nums[i]] = i;
    }
    return {};
}`,

      go: `package main

func twoSum(nums []int, target int) []int {
	seen := make(map[int]int, len(nums))
	for i, n := range nums {
		if j, ok := seen[target-n]; ok {
			return []int{j, i}
		}
		seen[n] = i
	}
	return []int{}
}`,
    },
  },

  'py-valid-parens': {
    approach:
      'A stack. Every opening bracket is pushed; every closing bracket must match whatever is on top, which '
      + 'is popped. Anything left on the stack at the end was opened and never closed, so the string is only '
      + 'valid when the stack finishes empty.',
    complexity: { time: 'O(n)', space: 'O(n)' },
    watchFor:
      'Counting brackets instead of stacking them - that accepts "([)]". Popping an empty stack on a leading '
      + 'closing bracket. Returning True without checking the stack is empty, which accepts "(((".',
    solutions: {
      javascript: `function isValid(s) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];

  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (pairs[ch]) {
      if (stack.pop() !== pairs[ch]) return false;
    }
  }
  return stack.length === 0;
}

module.exports = isValid;`,

      typescript: `function isValid(s: string): boolean {
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const stack: string[] = [];

  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (pairs[ch]) {
      if (stack.pop() !== pairs[ch]) return false;
    }
  }
  return stack.length === 0;
}

export default isValid;`,

      python: `def is_valid(s):
    pairs = {')': '(', ']': '[', '}': '{'}
    stack = []

    for ch in s:
        if ch in '([{':
            stack.append(ch)
        elif ch in pairs:
            if not stack or stack.pop() != pairs[ch]:
                return False

    return not stack`,

      java: `import java.util.*;

class Solution {
    static boolean isValid(String s) {
        Map<Character, Character> pairs = Map.of(')', '(', ']', '[', '}', '{');
        Deque<Character> stack = new ArrayDeque<>();

        for (char ch : s.toCharArray()) {
            if (ch == '(' || ch == '[' || ch == '{') {
                stack.push(ch);
            } else if (pairs.containsKey(ch)) {
                if (stack.isEmpty() || stack.pop() != pairs.get(ch)) return false;
            }
        }
        return stack.isEmpty();
    }
}`,

      cpp: `#include <string>
#include <stack>
#include <unordered_map>
using namespace std;

bool isValid(const string& s) {
    unordered_map<char, char> pairs{ {')', '('}, {']', '['}, {'}', '{'} };
    stack<char> st;

    for (char ch : s) {
        if (ch == '(' || ch == '[' || ch == '{') {
            st.push(ch);
        } else if (pairs.count(ch)) {
            if (st.empty() || st.top() != pairs[ch]) return false;
            st.pop();
        }
    }
    return st.empty();
}`,

      go: `package main

func isValid(s string) bool {
	pairs := map[rune]rune{')': '(', ']': '[', '}': '{'}
	stack := []rune{}

	for _, ch := range s {
		if ch == '(' || ch == '[' || ch == '{' {
			stack = append(stack, ch)
			continue
		}
		open, ok := pairs[ch]
		if !ok {
			continue
		}
		if len(stack) == 0 || stack[len(stack)-1] != open {
			return false
		}
		stack = stack[:len(stack)-1]
	}

	return len(stack) == 0
}`,
    },
  },

  'py-fizzbuzz': {
    approach:
      'Test divisibility by 15 before 3 and 5, so a number divisible by both is caught once rather than '
      + 'being labelled twice. Everything else is the number as a string.',
    complexity: { time: 'O(n)', space: 'O(n) for the returned list' },
    watchFor:
      'Checking 3 and 5 before 15, which prints "Fizz" for 15. Printing instead of returning a list. '
      + 'Off-by-one at the ends - the range is 1 to n inclusive.',
    solutions: {
      javascript: `function fizzbuzz(n) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    if (i % 15 === 0) out.push('FizzBuzz');
    else if (i % 3 === 0) out.push('Fizz');
    else if (i % 5 === 0) out.push('Buzz');
    else out.push(String(i));
  }
  return out;
}

module.exports = fizzbuzz;`,

      typescript: `function fizzbuzz(n: number): string[] {
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    if (i % 15 === 0) out.push('FizzBuzz');
    else if (i % 3 === 0) out.push('Fizz');
    else if (i % 5 === 0) out.push('Buzz');
    else out.push(String(i));
  }
  return out;
}

export default fizzbuzz;`,

      python: `def fizzbuzz(n):
    out = []
    for i in range(1, n + 1):
        if i % 15 == 0:
            out.append("FizzBuzz")
        elif i % 3 == 0:
            out.append("Fizz")
        elif i % 5 == 0:
            out.append("Buzz")
        else:
            out.append(str(i))
    return out`,

      java: `import java.util.*;

class Solution {
    static List<String> fizzbuzz(int n) {
        List<String> out = new ArrayList<>(Math.max(0, n));
        for (int i = 1; i <= n; i++) {
            if (i % 15 == 0) out.add("FizzBuzz");
            else if (i % 3 == 0) out.add("Fizz");
            else if (i % 5 == 0) out.add("Buzz");
            else out.add(Integer.toString(i));
        }
        return out;
    }
}`,

      cpp: `#include <string>
#include <vector>
using namespace std;

vector<string> fizzbuzz(int n) {
    vector<string> out;
    out.reserve(n > 0 ? n : 0);
    for (int i = 1; i <= n; i++) {
        if (i % 15 == 0) out.push_back("FizzBuzz");
        else if (i % 3 == 0) out.push_back("Fizz");
        else if (i % 5 == 0) out.push_back("Buzz");
        else out.push_back(to_string(i));
    }
    return out;
}`,

      go: `package main

import "strconv"

func fizzbuzz(n int) []string {
	out := make([]string, 0, n)
	for i := 1; i <= n; i++ {
		switch {
		case i%15 == 0:
			out = append(out, "FizzBuzz")
		case i%3 == 0:
			out = append(out, "Fizz")
		case i%5 == 0:
			out = append(out, "Buzz")
		default:
			out = append(out, strconv.Itoa(i))
		}
	}
	return out
}`,
    },
  },

  /* ── SQL ─────────────────────────────────────────────────────────── */
  'sql-top-salaries': {
    approach:
      'Rank the salaries inside each department with DENSE_RANK, then keep ranks 1 to 3. DENSE_RANK rather '
      + 'than ROW_NUMBER or RANK because the question asks for the top three *unique* salaries: two people on '
      + 'the same salary share a rank and do not use up two of the three places.',
    complexity: { time: 'One pass plus the window sort', space: 'O(rows)' },
    watchFor:
      'ROW_NUMBER, which gives two people on the same salary different ranks and drops the third distinct '
      + 'salary. A LIMIT 3, which caps the whole result rather than each department. Filtering on the window '
      + 'function in WHERE instead of wrapping it in a subquery - most engines reject that outright.',
    note:
      'This one is a query against two tables, so SQL is the only language it has an answer in - the '
      + 'editor offers SQL for this challenge for that reason. A submission written in one of the general '
      + 'languages has answered a different question and should be marked as such rather than against this.',
    solutions: {
      sql: `SELECT Department, Employee, Salary
FROM (
    SELECT
        d.name   AS Department,
        e.name   AS Employee,
        e.salary AS Salary,
        DENSE_RANK() OVER (
            PARTITION BY e.departmentId
            ORDER BY e.salary DESC
        ) AS salary_rank
    FROM Employee e
    JOIN Department d ON d.id = e.departmentId
) ranked
WHERE salary_rank <= 3
ORDER BY Department ASC, Salary DESC;`,
    },
  },

  /* ── General ─────────────────────────────────────────────────────── */
  'gen-reverse-string': {
    approach:
      'Split on runs of whitespace, discard the empty pieces that leading and trailing spaces produce, '
      + 'reverse the list of words and join it back with single spaces. Most languages have a split that '
      + 'already drops the empties - Python\'s bare split(), Go\'s strings.Fields, C++\'s stream extraction - '
      + 'which is why the "extra whitespace" part of the question disappears in those.',
    complexity: { time: 'O(n)', space: 'O(n)' },
    watchFor:
      'Splitting on a single space, which leaves empty strings from "a good   example" and doubles the '
      + 'spaces in the output. Reversing the characters instead of the words. Leading or trailing space left '
      + 'in the result.',
    solutions: {
      javascript: `function reverseWords(s) {
  return s.split(/\\s+/).filter(Boolean).reverse().join(' ');
}

module.exports = reverseWords;`,

      typescript: `function reverseWords(s: string): string {
  return s.split(/\\s+/).filter(Boolean).reverse().join(' ');
}

export default reverseWords;`,

      python: `def reverse_words(s):
    # Bare split() splits on any run of whitespace and drops the empties.
    return " ".join(reversed(s.split()))`,

      java: `class Solution {
    static String reverseWords(String s) {
        String[] words = s.trim().split("\\\\s+");
        StringBuilder sb = new StringBuilder();
        for (int i = words.length - 1; i >= 0; i--) {
            if (words[i].isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(words[i]);
        }
        return sb.toString();
    }
}`,

      cpp: `#include <string>
#include <sstream>
#include <vector>
using namespace std;

string reverseWords(const string& s) {
    istringstream in(s);
    vector<string> words;
    string w;
    while (in >> w) words.push_back(w);   // >> skips runs of whitespace

    string out;
    for (int i = (int)words.size() - 1; i >= 0; i--) {
        if (!out.empty()) out += ' ';
        out += words[i];
    }
    return out;
}`,

      go: `package main

import "strings"

func reverseWords(s string) string {
	words := strings.Fields(s) // splits on any whitespace run, drops empties
	for i, j := 0, len(words)-1; i < j; i, j = i+1, j-1 {
		words[i], words[j] = words[j], words[i]
	}
	return strings.Join(words, " ")
}`,
    },
  },
};

/**
 * The model answer for a challenge, or null when none has been written.
 *
 * Returning null rather than an empty shell matters: the answer key says "no
 * model answer recorded" instead of showing an empty code block, so a gap in
 * the bank reads as a gap rather than as a challenge with no answer.
 */
export function solutionsFor(challengeId) {
  const entry = CHALLENGE_SOLUTIONS[challengeId];
  if (!entry) return null;

  return {
    approach: entry.approach,
    complexity: entry.complexity || null,
    watchFor: entry.watchFor || null,
    note: entry.note || null,
    // Ordered the way the editor lists them, so the key reads in the same
    // order as the dropdown the candidate chose from.
    languages: Object.keys(SOLUTION_LANGUAGES)
      .filter(lang => entry.solutions[lang])
      .map(lang => ({
        id: lang,
        label: SOLUTION_LANGUAGES[lang],
        code: entry.solutions[lang],
      })),
  };
}

/** How many challenges in the bank have a model answer - used by the tests. */
export const SOLVED_CHALLENGE_IDS = Object.keys(CHALLENGE_SOLUTIONS);
