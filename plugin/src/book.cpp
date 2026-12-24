#include "book.h"

#include <algorithm>
#include <cstdlib>

namespace book {
std::vector<std::string> cells(const std::string& line) {
    std::vector<std::string> out;
    for (size_t at = 0; at != std::string::npos;) {
        const auto tab = line.find('\t', at);
        out.push_back(line.substr(at, tab == std::string::npos ? tab : tab - at).substr(0, 300));
        at = tab == std::string::npos ? tab : tab + 1;
    }
    return out;
}

Book parse(const std::string& body) {
    Book out;
    for (size_t at = 0; at < body.size();) {
        const auto end = std::min(body.find('\n', at), body.size());
        const auto cell = cells(body.substr(at, end - at));
        at = end + 1;
        if (cell.size() == 3 && cell[0] == "T") out[std::atoi(cell[1].c_str())].title = cell[2];
        if (cell.size() == 9 && cell[0] == "C") {
            auto& charts = out[std::atoi(cell[1].c_str())].charts;
            if (charts.size() < 8) charts.push_back({std::atoi(cell[2].c_str()), std::clamp(std::atoi(cell[3].c_str()), 0, 5), cell[4], cell[5], cell[6], cell[7], cell[8]});
        }
    }
    return out;
}

Last last_of(const std::string& body) {
    // Vem logo no princípio, antes dos mapas.
    for (size_t at = 0, line = 0; at < body.size() && line < 3; line++) {
        const auto end = std::min(body.find('\n', at), body.size());
        const auto cell = cells(body.substr(at, end - at));
        at = end + 1;
        if (cell.size() == 9 && cell[0] == "L") return {std::strtoll(cell[1].c_str(), nullptr, 10), cell[2], cell[3], cell[4], cell[5], cell[6], cell[7], cell[8] == "1"};
    }
    return {};
}

double floor_of(const std::string& body) {
    const auto first = body.find('\n');
    if (first == std::string::npos || body.compare(first + 1, 2, "F\t") != 0) return -1;
    return std::strtod(body.substr(first + 3, 12).c_str(), nullptr);
}
}
