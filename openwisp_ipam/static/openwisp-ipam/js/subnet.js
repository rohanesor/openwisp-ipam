/*jslint browser:true */
/*globals onUpdate*/

function normalizeIP(ip_address) {
  "use strict";
  return ip_address ? ip_address.split(":").join("").split(".").join("") : null;
}

function dismissAddAnotherPopup(win, ip_address) {
  "use strict";
  win.close();
  var id = normalizeIP(ip_address);
  var host = django.jQuery("#addr_" + id);
  host.replaceWith('<a class="used" id="addr_' + id + '">' + ip_address + "</a>");
}

django.jQuery(function ($) {
  "use strict";
  $("#jstree").on("ready.jstree", function (e, data) {
    // A trick to open the tree automatically
    // till the point of the current node only.
    $("#jstree").jstree(true).select_node(window.current_subnet);
    $("#jstree").jstree(true).deselect_node(window.current_subnet);
  });
  $("#jstree")
    .jstree()
    .bind("activate_node.jstree", function (e, data) {
      // Open the specific subnet page that used clicked on.
      document.location.href = data.node.a_attr.href;
    });

  // go to keyup
  $("#goto-input").on("keyup", function (event) {
    event.preventDefault();
    if (event.key === "Enter") {
      django.jQuery("#goto-button").trigger("click");
    }
  });
});

function initHostsInfiniteScroll(
  $,
  current_subnet,
  address_add_url,
  address_change_url,
) {
  "use strict";
  var renderedPages = 5,
    fetchedPages = [],
    busy = false,
    nextPageUrl = "/api/v1/ipam/subnet/" + current_subnet + "/hosts/",
    searchQuery = "",
    lastRenderedPage = 0; //1 based indexing (0 -> no page rendered)
  function addressListItem(addr) {
    var id = normalizeIP(addr.address);
    if (addr.used) {
      //note 1234 was passed as a dummy to be later on replaced in the script
      return (
        '<a class = "used" href=\"' +
        address_change_url.replace("1234", addr.ip_address_id) +
        "?_to_field=id&amp;_popup=1&amp;ip_address=" +
        addr.address +
        "&amp;subnet=" +
        current_subnet +
        '"onclick="return showAddAnotherPopup(this);">' +
        addr.address +
        "</a>"
      );
    }
    if (addr.reserved) {
      return '<span class="reserved">' + addr.address + "</span>";
    }
    return (
      '<a href=\"' +
      address_add_url +
      "?_to_field=id&amp;_popup=1&amp;ip_address=" +
      addr.address +
      "&amp;subnet=" +
      current_subnet +
      '"onclick="return showAddAnotherPopup(this);" ' +
      'id="addr_' +
      id +
      '">' +
      addr.address +
      "</a>"
    );
  }
  function pageContainer(page) {
    var div = $('<div class="page"></div>');
    page.forEach(function (address) {
      div.append(addressListItem(address));
    });
    return div;
  }
  function validateIp(ip_address, callback) {
    if (ip_address === "") {
      callback(true);
      return;
    }
    $.ajax({
      type: "GET",
      url: "/api/v1/ipam/subnet/" + current_subnet + "/hosts/?start=" + ip_address,
      success: function (res) {
        callback(res.results[0].address === ip_address);
      },
      error: function (error) {
        callback(false);
        throw error;
      },
    });
  }
  function goTo() {
    var input = $("#goto-input").val().toLowerCase().trim();
    validateIp(input, function (isValid) {
      if (isValid) {
        $("#invalid-address").hide();
        if (input !== searchQuery) {
          searchQuery = input;
          nextPageUrl =
            "/api/v1/ipam/subnet/" + current_subnet + "/hosts/?start=" + searchQuery;
          $("#subnet-visual").empty();
          fetchedPages = [];
          lastRenderedPage = 0;
          busy = false;
          onUpdate();
        }
      } else {
        $("#invalid-address").show();
      }
    });
  }
  function appendPage() {
    $("#subnet-visual").append(pageContainer(fetchedPages[lastRenderedPage]));
    if (lastRenderedPage >= renderedPages) {
      var removedDiv = $("#subnet-visual div:first");
      $("#subnet-visual").scrollTop(
        $("#subnet-visual").scrollTop() - removedDiv.height(),
      );
      removedDiv.remove();
    }
    lastRenderedPage += 1;
    busy = false;
    onUpdate();
  }
  function fetchNextPage() {
    $.ajax({
      type: "GET",
      url: nextPageUrl,
      success: function (res) {
        fetchedPages.push(res.results);
        nextPageUrl = res.next;
        appendPage();
      },
      error: function (error) {
        busy = false;
        throw error;
      },
    });
  }
  function pageDown() {
    busy = true;
    if (fetchedPages.length > lastRenderedPage) {
      appendPage();
    } else if (nextPageUrl !== null) {
      fetchNextPage();
    } else {
      busy = false;
    }
  }
  function pageUp() {
    busy = true;
    if (lastRenderedPage > renderedPages) {
      $("#subnet-visual div:last").remove();
      var addedDiv = pageContainer(fetchedPages[lastRenderedPage - renderedPages - 1]);
      $("#subnet-visual").prepend(addedDiv);
      $("#subnet-visual").scrollTop(
        $("#subnet-visual").scrollTop() + addedDiv.height(),
      );
      lastRenderedPage -= 1;
    }
    busy = false;
  }
  function onUpdate() {
    if (!busy) {
      var scrollTop = $("#subnet-visual").scrollTop(),
        scrollBottom = scrollTop + $("#subnet-visual").innerHeight(),
        height = $("#subnet-visual")[0].scrollHeight;
      if (height * 0.75 <= scrollBottom) {
        pageDown();
      } else if (height * 0.25 >= scrollTop) {
        pageUp();
      }
    }
  }
  $("#goto-button").on("click", function () {
    goTo();
  });
  $("#subnet-visual").scroll(onUpdate);
  onUpdate();
}

function formatAllocationShare(value, total) {
  "use strict";
  // Plotly rounds percentages, so one used address in a large subnet
  // would be reported as 0% used and 100% available.
  if (value === 0 || value === total) {
    return value === 0 ? "0%" : "100%";
  }
  var share = (value / total) * 100;
  if (share < 0.01) {
    return "<0.01%";
  }
  if (share > 99.99) {
    return ">99.99%";
  }
  return parseFloat(share.toFixed(2)) + "%";
}

function initSubnetAllocationGraph($, allocationUrl, labels, title) {
  "use strict";
  var rootStyle = getComputedStyle(document.documentElement),
    addresses = gettext("addresses"),
    graph = document.getElementById("graph"),
    height = 450,
    margin = { t: 60, r: 20, b: 20, l: 20 };
  $.ajax({
    type: "GET",
    url: allocationUrl,
    success: function (allocation) {
      var values = [allocation.available, allocation.reserved, allocation.used],
        total = allocation.available + allocation.reserved + allocation.used,
        shares = values.map(function (value) {
          return formatAllocationShare(value, total);
        }),
        sliceText = shares.slice(),
        annotations = [],
        plotWidth = graph.clientWidth - margin.l - margin.r,
        radius = Math.min(plotWidth, height - margin.t - margin.b) / 2,
        textColor = rootStyle.getPropertyValue("--ow-color-white").trim(),
        i;
      for (i = 0; i < values.length; i += 1) {
        // Plotly centers the label of a slice covering the whole pie, but
        // places the label of an almost full slice at its centroid, far
        // below the center. Show such a label at the center instead.
        if (values[i] && values[i] !== total && values[i] / total >= 0.99) {
          sliceText[i] = "";
          annotations.push({
            text: shares[i],
            x: 0.5,
            y: 0.5,
            showarrow: false,
            font: { size: 18, color: textColor },
          });
        }
      }
      Plotly.newPlot(
        "graph",
        [
          {
            values: values,
            labels: labels.map(function (label, index) {
              return label + ": " + values[index].toLocaleString();
            }),
            customdata: labels.map(function (label) {
              return label.toLowerCase();
            }),
            text: sliceText,
            hovertext: shares,
            type: "pie",
            sort: false,
            hovertemplate:
              "%{value:,.0f} %{customdata} " +
              addresses +
              " (%{hovertext})<extra></extra>",
            textinfo: "text",
            marker: {
              colors: [
                rootStyle.getPropertyValue("--ow-color-success").trim(),
                rootStyle.getPropertyValue("--ipam-color-reserved").trim(),
                rootStyle.getPropertyValue("--ow-color-danger").trim(),
              ],
            },
            textfont: {
              size: 18,
              color: textColor,
            },
          },
        ],
        {
          title: { text: title, x: 0.5, xref: "paper" },
          height: height,
          margin: margin,
          annotations: annotations,
          // Keep the legend next to the lower-right edge of the pie
          // instead of the far right of the canvas.
          legend: {
            x: 0.5 + (radius + 20) / plotWidth,
            xanchor: "left",
            y: 0,
            yanchor: "bottom",
          },
        },
      ).then(
        function () {
          $("#graph-loading").addClass("hide");
        },
        function (error) {
          console.error("Unable to render subnet allocation", error);
          $("#graph-error").removeClass("hide");
          $("#graph-loading").addClass("hide");
        },
      );
    },
    error: function (xhr, status, error) {
      console.error("Unable to load subnet allocation", status, error);
      $("#graph-error").removeClass("hide");
      $("#graph-loading").addClass("hide");
    },
  });
}
